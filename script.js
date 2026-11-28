'use strict';

const loginPanel = document.querySelector('.page-shell');
const appShell = document.querySelector('#app-shell');
const loginForm = document.querySelector('#login-form');
const loginIdInput = document.querySelector('#library-id');
const passwordInput = document.querySelector('#password');
const passwordToggle = document.querySelector('#password-toggle');
const loginMessage = document.querySelector('#form-message');
const appNotice = document.querySelector('#app-notice');
const pageTitles = {
  dashboard: 'Overview',
  books: 'Book catalogue',
  students: 'Student management',
  librarians: 'Librarian accounts',
  locations: 'Racks & shelves',
  loans: 'Issue & return',
};

let currentUser = null;
let locationsCache = [];
let chatbotHistory = [];
let selectedBookSection = '';
let bookPage = 1;
let bookPageSize = 48;
let bookTotal = 0;
let bookSort = 'title';
let booksAvailableOnly = false;
let bookRequestId = 0;
let bookSearchTimer;
const botAvatarFallback = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="#e4f0e7"/><path d="M48 17V9" stroke="#315653" stroke-width="4" stroke-linecap="round"/><circle cx="48" cy="8" r="5" fill="#d2a75f"/><rect x="17" y="21" width="62" height="48" rx="18" fill="#8dad9a"/><rect x="23" y="27" width="50" height="36" rx="13" fill="#315653"/><circle cx="37" cy="42" r="4" fill="#a5ead4"/><circle cx="59" cy="42" r="4" fill="#a5ead4"/><path d="M38 51q10 10 20 0" fill="none" stroke="#e6c982" stroke-width="3" stroke-linecap="round"/><path d="M25 69h46v16H25z" fill="#fffdf7"/><path d="M48 70v14" stroke="#b9cec0" stroke-width="2"/></svg>',
)}`;

async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (typeof options.body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    if (response.ok) throw new Error('The server returned an unreadable response.');
  }
  if (!response.ok) throw new Error(payload.error || 'The request could not be completed.');
  return payload;
}

function setFieldError(input, message) {
  const error = document.querySelector(`#${input.id}-error`);
  input.closest('.input-wrap').classList.toggle('has-error', Boolean(message));
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  error.textContent = message;
}

function showNotice(message = '', type = 'error') {
  appNotice.textContent = message;
  appNotice.classList.toggle('success', type === 'success' && Boolean(message));
  appNotice.hidden = !message;
}

function createCell(value, className = '') {
  const cell = document.createElement('td');
  cell.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
  if (className) cell.className = className;
  return cell;
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function isOverdue(loan) {
  return !loan.returnedAt && new Date(loan.dueAt).getTime() < Date.now();
}

function statusBadge(label, overdue = false) {
  const badge = document.createElement('span');
  badge.className = `status-badge${overdue ? ' overdue' : ''}`;
  badge.textContent = overdue ? 'Overdue' : label;
  return badge;
}

function isLibrarian() {
  return currentUser && ['admin', 'librarian'].includes(currentUser.role);
}

function storedImageUrl(imagePath) {
  if (!imagePath) return '';
  return /^https?:\/\//i.test(imagePath) ? imagePath : `/uploads/${imagePath}`;
}

function imageElement(src, alt, className, placeholder) {
  const image = document.createElement('img');
  image.className = className;
  image.alt = alt;
  image.loading = 'lazy';
  image.src = src || placeholder;
  image.addEventListener('error', () => {
    image.src = placeholder;
  }, { once: true });
  return image;
}

function ensureBotAvatar(image) {
  const useFallback = () => {
    image.src = botAvatarFallback;
  };
  if (image.complete && image.naturalWidth === 0) useFallback();
  else image.addEventListener('error', useFallback, { once: true });
}

function bookCoverPlaceholder(book) {
  const subject = `${book.category || ''} ${book.title || ''}`.toLocaleLowerCase();
  const themes = [
    { match: /engineer|electronic|computer|math|science|technology|programming/, colors: ['#142e49', '#60c7c0', '#e3b46b'] },
    { match: /business|management|econom|commerce|account/, colors: ['#3d294f', '#df9b6b', '#e8d59b'] },
    { match: /literature|english|language|poetry|novel|communication/, colors: ['#21483f', '#b7cc9d', '#e4c47d'] },
    { match: /history|social|politic|geography|culture/, colors: ['#593d32', '#d99968', '#edcc91'] },
  ];
  const [background, accent, highlight] = (themes.find((theme) => theme.match.test(subject)) || {
    colors: ['#315653', '#b8d5ca', '#d7b579'],
  }).colors;
  const escapeXml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  })[character]);
  const words = String(book.title || 'Library book').split(/\s+/);
  const titleLines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > 18 && line && titleLines.length < 2) {
      titleLines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) titleLines.push(line);
  if (titleLines.length > 3) titleLines.splice(3, titleLines.length - 3, `${titleLines[2].slice(0, 15)}…`);
  const titleArt = titleLines.map((text, index) =>
    `<text x="12" y="${83 + index * 10}" fill="#fffdf7" font-family="Georgia,serif" font-size="7" font-weight="bold">${escapeXml(text)}</text>`
  ).join('');
  const category = escapeXml(String(book.category || 'General').slice(0, 22).toLocaleUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 128"><rect width="96" height="128" rx="8" fill="#eef2ef"/><rect x="10" y="8" width="76" height="112" rx="5" fill="${background}"/><path d="M10 75 54 8h32v112H10z" fill="${accent}" opacity=".18"/><circle cx="67" cy="38" r="19" fill="none" stroke="${accent}" stroke-width="2"/><path d="M54 38h26M67 25v26M58 29l18 18M76 29 58 47" stroke="${highlight}" stroke-width="1.5" opacity=".9"/><text x="12" y="19" fill="${highlight}" font-family="Arial,sans-serif" font-size="5" letter-spacing=".7">${category}</text>${titleArt}<path d="M12 108h28" stroke="${accent}" stroke-width="2" stroke-linecap="round"/><text x="12" y="115" fill="#fffdf7" opacity=".75" font-family="Arial,sans-serif" font-size="4" letter-spacing="1">RKM LIBRARY</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function showApplication(user) {
  currentUser = user;
  loginPanel.hidden = true;
  appShell.hidden = false;
  document.querySelector('#account-name').textContent = user.displayName;
  document.querySelector('#account-role').textContent =
    user.role === 'admin' ? 'Administrator' : user.role === 'librarian' ? 'Librarian' : 'Student';
  document.querySelector('#account-avatar').textContent = user.displayName.trim().charAt(0).toUpperCase() || 'R';
  document.querySelector('#welcome-name').textContent = user.displayName.split(/\s+/)[0];
  document.querySelectorAll('.librarian-only').forEach((element) => {
    if (element.id === 'book-form') {
      if (!['admin', 'librarian'].includes(user.role)) element.hidden = true;
    } else {
      element.hidden = !['admin', 'librarian'].includes(user.role);
    }
  });
  document.querySelectorAll('.admin-only').forEach((element) => {
    element.hidden = user.role !== 'admin';
  });
  document.querySelector('.loans-nav-label').textContent =
    isLibrarian() ? 'Issue & return' : 'My loans';
  document.querySelector('#loans-heading').textContent =
    isLibrarian() ? 'Issue & return' : 'My loans';
  document.querySelector('#loans-description').textContent =
    isLibrarian()
      ? 'Check out a copy to a student or record its return.'
      : 'Keep track of the books currently checked out to you.';
  document.querySelector('#loans-table-title').textContent =
    isLibrarian() ? 'Active & recent loans' : 'Your loans';
  document.querySelector('#dashboard-loans-title').textContent =
    isLibrarian() ? 'Recent loans' : 'Your recent loans';
  navigateTo('dashboard');
}

async function loadDashboard() {
  const { stats, loans } = await api('/api/dashboard');
  document.querySelector('#metric-titles').textContent = stats.titles;
  document.querySelector('#metric-available').textContent = stats.availableCopies;
  document.querySelector('#metric-loans').textContent = stats.activeLoans;
  document.querySelector('#metric-students').textContent = stats.students ?? 0;
  const body = document.querySelector('#dashboard-loans');
  body.replaceChildren();
  for (const loan of loans) {
    const row = document.createElement('tr');
    const book = document.createElement('td');
    const title = document.createElement('strong');
    title.className = 'table-primary-text';
    title.textContent = loan.title;
    const author = document.createElement('span');
    author.className = 'table-secondary-text';
    author.textContent = loan.author;
    book.append(title, author);
    row.append(book);
    if (isLibrarian()) row.append(createCell(`${loan.studentName} · ${loan.libraryId}`));
    row.append(createCell(formatDate(loan.dueAt)));
    const status = document.createElement('td');
    status.append(statusBadge(loan.returnedAt ? 'Returned' : 'On loan', isOverdue(loan)));
    row.append(status);
    body.append(row);
  }
  document.querySelector('#dashboard-empty').hidden = loans.length > 0;
}

async function loadLocations() {
  const { locations } = await api('/api/locations');
  locationsCache = locations;
  const body = document.querySelector('#locations-table');
  body.replaceChildren();
  for (const location of locations) {
    const row = document.createElement('tr');
    const photoCell = document.createElement('td');
    photoCell.append(imageElement(
      storedImageUrl(location.rackImagePath),
      `${location.rackName} rack`,
      'catalogue-image rack-thumbnail',
      '/assets/rack-placeholder.svg',
    ));
    row.append(
      photoCell,
      createCell(location.rackCode),
      createCell(location.rackName),
      createCell(location.shelfCode),
      createCell(location.shelfName),
      createCell(location.copies),
    );
    if (isLibrarian()) {
      const action = document.createElement('td');
      if (location.rackId) {
        const upload = document.createElement('input');
        upload.type = 'file';
        upload.accept = 'image/jpeg,image/png,image/webp';
        upload.className = 'sr-only rack-image-input';
        upload.dataset.rackId = String(location.rackId);
        const label = document.createElement('label');
        label.className = 'table-action upload-label';
        label.textContent = 'Upload photo';
        label.append(upload);
        action.append(label);
      } else {
        action.textContent = '—';
      }
      row.append(action);
    }
    body.append(row);
  }
  document.querySelector('#locations-empty').hidden = locations.length > 0;
  refreshLocationOptions();
}

function refreshLocationOptions() {
  const rackSelect = document.querySelector('.rack-options');
  const shelfSelect = document.querySelector('.shelf-options');
  const selectedRack = rackSelect.value;
  const selectedShelf = shelfSelect.value;
  const rackOptions = new Map();
  for (const location of locationsCache) {
    if (location.rackId) rackOptions.set(String(location.rackId), location.rackName);
  }
  rackSelect.replaceChildren(new Option('Choose a rack', ''));
  for (const [id, name] of rackOptions) rackSelect.add(new Option(name, id));
  rackSelect.value = selectedRack;

  shelfSelect.replaceChildren(new Option('Choose a shelf', ''));
  for (const location of locationsCache) {
    if (location.shelfId) {
      shelfSelect.add(new Option(`${location.rackCode} / ${location.shelfCode} — ${location.shelfName}`, location.shelfId));
    }
  }
  shelfSelect.value = selectedShelf;
}

async function loadBooks(search = '', append = false) {
  const requestId = ++bookRequestId;
  const requestPage = append ? bookPage + 1 : bookPage;
  const loadMoreButton = document.querySelector('#books-load-more');
  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  if (selectedBookSection) params.set('section', selectedBookSection);
  params.set('page', String(requestPage));
  params.set('pageSize', String(bookPageSize));
  params.set('sort', bookSort);
  if (booksAvailableOnly) params.set('availableOnly', 'true');

  const summary = document.querySelector('#books-summary');
  summary.textContent = 'Loading books…';
  loadMoreButton.disabled = true;
  loadMoreButton.textContent = 'Loading…';
  if (!append) {
    document.querySelector('#books-table').replaceChildren();
    document.querySelector('#books-pagination').hidden = true;
    document.querySelector('#books-empty').hidden = true;
  }
  let result;
  try {
    result = await api(`/api/books?${params}`);
    if (!Array.isArray(result.books)
      || !Number.isSafeInteger(result.total)
      || !Number.isSafeInteger(result.totalPages)) {
      throw new Error('The catalogue service needs a restart. Restart the library server and refresh this page.');
    }
  } catch (error) {
    if (requestId === bookRequestId) {
      summary.textContent = 'Could not load the catalogue.';
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = append
        ? `Load more books (${(bookTotal - bookPage * bookPageSize).toLocaleString()} remaining)`
        : 'Load more books';
      if (append) document.querySelector('#books-pagination').hidden = false;
    }
    throw error;
  }
  if (requestId !== bookRequestId) return;
  const { books, total, totalPages } = result;
  if (totalPages > 0 && requestPage > totalPages) {
    bookPage = 1;
    await loadBooks(search);
    return;
  }

  const body = document.querySelector('#books-table');
  for (const book of books) {
    const row = document.createElement('tr');
    const coverCell = document.createElement('td');
    coverCell.append(imageElement(
      storedImageUrl(book.coverPath) || `/api/books/${book.id}/cover`,
      `${book.title} cover`,
      'catalogue-image book-cover',
      bookCoverPlaceholder(book),
    ));
    const titleCell = document.createElement('td');
    const title = document.createElement('strong');
    title.className = 'table-primary-text';
    title.textContent = book.title;
    const category = document.createElement('span');
    category.className = 'table-secondary-text';
    category.textContent = book.category;
    titleCell.append(title, category);
    const rackCell = document.createElement('td');
    const rackImage = book.rackImagePaths?.split(',').filter(Boolean)[0];
    rackCell.append(imageElement(
      storedImageUrl(rackImage),
      `Rack location for ${book.title}`,
      'catalogue-image rack-thumbnail',
      '/assets/rack-placeholder.svg',
    ));
    row.append(
      coverCell,
      titleCell,
      createCell(book.author),
      createCell(book.isbn),
      createCell(book.locations),
      rackCell,
      createCell(`${book.availableCopies} / ${book.totalCopies}`),
    );
    if (isLibrarian()) {
      const coverAction = document.createElement('td');
      const coverInput = document.createElement('input');
      coverInput.type = 'file';
      coverInput.accept = 'image/jpeg,image/png,image/webp';
      coverInput.className = 'sr-only book-cover-input';
      coverInput.dataset.bookId = String(book.id);
      const coverLabel = document.createElement('label');
      coverLabel.className = 'table-action upload-label';
      coverLabel.textContent = book.coverPath ? 'Replace cover' : 'Upload cover';
      coverLabel.append(coverInput);
      coverAction.append(coverLabel);
      row.append(coverAction);
      const barcodes = createCell(book.availableBarcodes, 'barcode-list');
      row.append(barcodes);
    }
    body.append(row);
  }
  bookPage = requestPage;
  bookTotal = total;
  const emptyState = document.querySelector('#books-empty');
  emptyState.hidden = books.length > 0;
  const hasActiveFilters = Boolean(search.trim() || selectedBookSection || booksAvailableOnly);
  const emptyMessage = selectedBookSection && !search.trim() && !booksAvailableOnly
    ? 'No books are listed in this section yet.'
    : hasActiveFilters
      ? 'No books match these search and filter settings.'
      : 'No books found. Add the first title to get started.';
  document.querySelector('#books-empty-message').textContent = emptyMessage;
  const shownBooks = Math.min(bookPage * bookPageSize, total);
  summary.textContent = `Showing ${shownBooks.toLocaleString()} of ${total.toLocaleString()} books`;
  const pagination = document.querySelector('#books-pagination');
  pagination.hidden = totalPages <= bookPage;
  document.querySelector('#books-page-label').textContent = `Page ${bookPage} of ${totalPages}`;
  loadMoreButton.disabled = false;
  loadMoreButton.textContent = `Load more books (${(total - shownBooks).toLocaleString()} remaining)`;
}

async function loadBookSections() {
  const { sections, totalBooks } = await api('/api/book-sections');
  const container = document.querySelector('#book-sections');
  container.replaceChildren();
  const allSections = [{ id: '', name: 'All books', icon: '▦', count: totalBooks }, ...sections];
  for (const section of allSections) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `catalog-section${section.id === selectedBookSection ? ' active' : ''}`;
    button.dataset.section = section.id;
    button.setAttribute('aria-pressed', String(section.id === selectedBookSection));
    const icon = document.createElement('span');
    icon.className = 'catalog-section-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = section.icon;
    const name = document.createElement('span');
    name.className = 'catalog-section-name';
    name.textContent = section.name;
    const count = document.createElement('span');
    count.className = 'catalog-section-count';
    count.textContent = String(section.count);
    button.append(icon, name, count);
    container.append(button);
  }
}

async function loadStudents() {
  const { students } = await api('/api/students');
  const body = document.querySelector('#students-table');
  body.replaceChildren();
  for (const student of students) {
    const row = document.createElement('tr');
    row.append(
      createCell(student.libraryId),
      createCell(student.name),
      createCell(student.email),
      createCell(student.course),
    );
    body.append(row);
  }
  document.querySelector('#students-empty').hidden = students.length > 0;
}

async function loadLibrarians() {
  const { librarians } = await api('/api/librarians');
  const body = document.querySelector('#librarians-table');
  body.replaceChildren();
  for (const librarian of librarians) {
    const row = document.createElement('tr');
    row.append(
      createCell(librarian.name),
      createCell(librarian.email),
      createCell(librarian.googleLinked ? 'Google connected' : 'Waiting for first sign-in'),
    );
    body.append(row);
  }
  document.querySelector('#librarians-empty').hidden = librarians.length > 0;
}

async function loadLoans() {
  const { loans } = await api('/api/loans');
  const body = document.querySelector('#loans-table');
  body.replaceChildren();
  for (const loan of loans) {
    const row = document.createElement('tr');
    const bookCell = document.createElement('td');
    const title = document.createElement('strong');
    title.className = 'table-primary-text';
    title.textContent = loan.title;
    const barcode = document.createElement('span');
    barcode.className = 'table-secondary-text';
    barcode.textContent = loan.barcode;
    bookCell.append(title, barcode);
    row.append(bookCell);
    if (isLibrarian()) row.append(createCell(`${loan.studentName} · ${loan.libraryId}`));
    row.append(createCell(formatDate(loan.issuedAt)), createCell(formatDate(loan.dueAt)));
    const status = document.createElement('td');
    status.append(statusBadge(loan.returnedAt ? 'Returned' : 'On loan', isOverdue(loan)));
    row.append(status);
    if (isLibrarian()) {
      const action = document.createElement('td');
      if (!loan.returnedAt) {
        const returnButton = document.createElement('button');
        returnButton.type = 'button';
        returnButton.className = 'table-action';
        returnButton.dataset.returnLoan = String(loan.id);
        returnButton.textContent = 'Record return';
        action.append(returnButton);
      } else {
        action.textContent = '—';
      }
      row.append(action);
    }
    body.append(row);
  }
  document.querySelector('#loans-empty').hidden = loans.length > 0;
}

async function navigateTo(page) {
  const panel = document.querySelector(`[data-page-panel="${page}"]`);
  if (!panel
    || (page === 'students' || page === 'locations') && !isLibrarian()
    || page === 'librarians' && currentUser.role !== 'admin') {
    return;
  }
  document.querySelectorAll('.app-page').forEach((element) => {
    const active = element === panel;
    element.hidden = !active;
    element.classList.toggle('active', active);
  });
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.page === page);
  });
  document.querySelector('#page-title').textContent =
    currentUser.role === 'student' && page === 'loans' ? 'My loans' : pageTitles[page];
  document.querySelector('#breadcrumb').textContent =
    (currentUser.role === 'student' && page === 'loans' ? 'MY LOANS' : pageTitles[page]).toUpperCase();
  showNotice();
  try {
    if (page === 'dashboard') await loadDashboard();
    if (page === 'books') {
      bookPage = 1;
      if (isLibrarian()) await loadLocations();
      await Promise.all([
        loadBookSections(),
        loadBooks(document.querySelector('#book-search').value),
      ]);
    }
    if (page === 'students') await loadStudents();
    if (page === 'librarians') await loadLibrarians();
    if (page === 'locations') await loadLocations();
    if (page === 'loans') await loadLoans();
  } catch (error) {
    showNotice(error.message);
  }
}

function bindForm(formSelector, handler) {
  document.querySelector(formSelector).addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      await handler(new FormData(form), form);
    } catch (error) {
      showNotice(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

passwordToggle.addEventListener('click', () => {
  const showingPassword = passwordInput.type === 'password';
  passwordInput.type = showingPassword ? 'text' : 'password';
  passwordToggle.setAttribute('aria-pressed', String(showingPassword));
  passwordToggle.setAttribute('aria-label', showingPassword ? 'Hide password' : 'Show password');
});

for (const input of [loginIdInput, passwordInput]) {
  input.addEventListener('input', () => {
    setFieldError(input, '');
    loginMessage.textContent = '';
  });
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginMessage.textContent = '';
  const identifier = loginIdInput.value.trim();
  const password = passwordInput.value;
  setFieldError(loginIdInput, identifier ? '' : 'Enter your library ID or email.');
  setFieldError(passwordInput, password ? '' : 'Enter your password.');
  if (!identifier || !password) {
    (!identifier ? loginIdInput : passwordInput).focus();
    return;
  }

  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const { user } = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier,
        password,
        remember: loginForm.elements.remember.checked,
      }),
    });
    loginForm.reset();
    showApplication(user);
  } catch (error) {
    loginMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    currentUser = null;
    appShell.hidden = true;
    loginPanel.hidden = false;
    loginMessage.textContent = '';
    loginIdInput.focus();
  } catch (error) {
    showNotice(error.message);
  }
});

document.querySelectorAll('[data-page], [data-go-page]').forEach((button) => {
  button.addEventListener('click', () => {
    const page = button.dataset.page || button.dataset.goPage;
    if (currentUser) navigateTo(page);
  });
});

document.querySelector('#toggle-book-form').addEventListener('click', () => {
  const form = document.querySelector('#book-form');
  form.hidden = !form.hidden;
  if (!form.hidden) form.querySelector('input[name="title"]').focus();
});

document.querySelector('#book-search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearTimeout(bookSearchTimer);
  bookPage = 1;
  try {
    await loadBooks(document.querySelector('#book-search').value);
    showNotice();
  } catch (error) {
    showNotice(error.message);
  }
});

const bookSearchInput = document.querySelector('#book-search');
const bookSearchClear = document.querySelector('#book-search-clear');
bookSearchInput.addEventListener('input', () => {
  clearTimeout(bookSearchTimer);
  bookPage = 1;
  bookSearchClear.hidden = !bookSearchInput.value;
  bookSearchTimer = setTimeout(() => {
    loadBooks(bookSearchInput.value).catch((error) => showNotice(error.message));
  }, 250);
});

bookSearchClear.addEventListener('click', () => {
  clearTimeout(bookSearchTimer);
  bookSearchInput.value = '';
  bookSearchClear.hidden = true;
  bookPage = 1;
  loadBooks('').catch((error) => showNotice(error.message));
  bookSearchInput.focus();
});

document.querySelector('#book-availability').addEventListener('change', (event) => {
  clearTimeout(bookSearchTimer);
  booksAvailableOnly = event.target.value === 'available';
  bookPage = 1;
  loadBooks(bookSearchInput.value).catch((error) => showNotice(error.message));
});

document.querySelector('#book-sort').addEventListener('change', (event) => {
  clearTimeout(bookSearchTimer);
  bookSort = event.target.value;
  bookPage = 1;
  loadBooks(bookSearchInput.value).catch((error) => showNotice(error.message));
});

document.querySelector('#book-page-size').addEventListener('change', (event) => {
  clearTimeout(bookSearchTimer);
  bookPageSize = Number(event.target.value);
  bookPage = 1;
  loadBooks(bookSearchInput.value).catch((error) => showNotice(error.message));
});

document.querySelector('#books-load-more').addEventListener('click', () => {
  if (bookPage * bookPageSize >= bookTotal) return;
  clearTimeout(bookSearchTimer);
  loadBooks(bookSearchInput.value, true).catch((error) => showNotice(error.message));
});

document.querySelector('#clear-book-filters').addEventListener('click', () => {
  clearTimeout(bookSearchTimer);
  bookSearchInput.value = '';
  bookSearchClear.hidden = true;
  document.querySelector('#book-availability').value = 'all';
  document.querySelector('#book-sort').value = 'title';
  booksAvailableOnly = false;
  bookSort = 'title';
  bookPage = 1;
  selectedBookSection = '';
  document.querySelectorAll('.catalog-section').forEach((sectionButton) => {
    const active = sectionButton.dataset.section === '';
    sectionButton.classList.toggle('active', active);
    sectionButton.setAttribute('aria-pressed', String(active));
  });
  loadBooks('').catch((error) => showNotice(error.message));
});

document.querySelector('#book-sections').addEventListener('click', async (event) => {
  const button = event.target.closest('.catalog-section');
  if (!button) return;
  clearTimeout(bookSearchTimer);
  selectedBookSection = button.dataset.section;
  bookPage = 1;
  document.querySelectorAll('.catalog-section').forEach((sectionButton) => {
    const active = sectionButton.dataset.section === selectedBookSection;
    sectionButton.classList.toggle('active', active);
    sectionButton.setAttribute('aria-pressed', String(active));
  });
  try {
    await loadBooks(document.querySelector('#book-search').value);
    showNotice();
  } catch (error) {
    showNotice(error.message);
  }
});

bindForm('#book-form', async (data, form) => {
  await api('/api/books', {
    method: 'POST',
    body: data,
  });
  form.reset();
  form.hidden = true;
  bookPage = 1;
  await Promise.all([loadLocations(), loadBookSections()]);
  await loadBooks(document.querySelector('#book-search').value);
  showNotice('Book and copies added to the catalogue.', 'success');
});

bindForm('#student-form', async (data, form) => {
  await api('/api/students', {
    method: 'POST',
    body: JSON.stringify(Object.fromEntries(data)),
  });
  form.reset();
  await loadStudents();
  await loadDashboard();
  showNotice('Student account created.', 'success');
});

bindForm('#rack-form', async (data, form) => {
  await api('/api/racks', { method: 'POST', body: data });
  form.reset();
  await loadLocations();
  showNotice('Rack created.', 'success');
});

bindForm('#shelf-form', async (data, form) => {
  await api('/api/shelves', { method: 'POST', body: JSON.stringify(Object.fromEntries(data)) });
  form.reset();
  await loadLocations();
  showNotice('Shelf created.', 'success');
});

bindForm('#librarian-form', async (data, form) => {
  await api('/api/librarians', {
    method: 'POST',
    body: JSON.stringify(Object.fromEntries(data)),
  });
  form.reset();
  await loadLibrarians();
  showNotice('Librarian account created. They can sign in with their Google account.', 'success');
});

const chatbotPanel = document.querySelector('#chatbot-panel');
const chatbotLauncher = document.querySelector('#chatbot-launcher');
const chatbotMessages = document.querySelector('#chatbot-messages');
const chatbotForm = document.querySelector('#chatbot-form');
const chatbotInput = document.querySelector('#chatbot-input');
const chatbotSend = document.querySelector('#chatbot-send');

document.querySelectorAll('.chatbot-header-avatar, .chatbot-launcher-avatar img, .chatbot-message-avatar')
  .forEach(ensureBotAvatar);

function appendChatMessage(role, text) {
  const message = document.createElement('div');
  message.className = `chatbot-message ${role}`;
  if (role === 'bot') {
    const avatar = document.createElement('img');
    avatar.src = '/assets/rkm-library-bot.svg';
    avatar.alt = '';
    avatar.className = 'chatbot-message-avatar';
    ensureBotAvatar(avatar);
    message.append(avatar);
  }
  const bubble = document.createElement('div');
  bubble.className = 'chatbot-bubble';
  const content = document.createElement('p');
  content.textContent = text;
  bubble.append(content);
  message.append(bubble);
  chatbotMessages.append(message);
  chatbotMessages.scrollTop = chatbotMessages.scrollHeight;
  return bubble;
}

function appendChatBook(bubble, book) {
  const card = document.createElement('article');
  card.className = 'chatbot-book';
  card.append(imageElement(
    storedImageUrl(book.coverPath) || `/api/books/${book.id}/cover`,
    `${book.title} cover`,
    'chatbot-book-cover',
    bookCoverPlaceholder(book),
  ));
  const details = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = book.title;
  const author = document.createElement('span');
  author.textContent = book.author;
  const location = document.createElement('small');
  location.textContent = `Shelf: ${book.locations || 'Location not recorded'}`;
  details.append(title, author, location);
  const rackImagePath = book.rackImagePaths?.split(',').filter(Boolean)[0];
  card.append(details, imageElement(
    storedImageUrl(rackImagePath),
    `Rack for ${book.title}`,
    'chatbot-rack-image',
    '/assets/rack-placeholder.svg',
  ));
  bubble.append(card);
}

function setChatbotOpen(open) {
  chatbotPanel.hidden = !open;
  chatbotLauncher.setAttribute('aria-expanded', String(open));
  if (open) chatbotInput.focus();
}

chatbotLauncher.addEventListener('click', () => setChatbotOpen(chatbotPanel.hidden));
document.querySelector('#chatbot-close').addEventListener('click', () => setChatbotOpen(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !chatbotPanel.hidden) setChatbotOpen(false);
});

chatbotMessages.addEventListener('click', (event) => {
  const prompt = event.target.closest('[data-chat-prompt]');
  if (!prompt) return;
  chatbotInput.value = prompt.dataset.chatPrompt;
  chatbotForm.requestSubmit();
});

chatbotForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const query = chatbotInput.value.trim();
  if (!query || chatbotSend.disabled) return;

  appendChatMessage('user', query);
  chatbotInput.value = '';
  chatbotMessages.querySelector('.chatbot-suggestions')?.remove();
  chatbotSend.disabled = true;
  chatbotSend.setAttribute('aria-busy', 'true');
  const waiting = appendChatMessage('bot', 'Let me look through the available books…');
  waiting.classList.add('chatbot-bubble-loading');

  try {
    const { reply, recommendations } = await api('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ message: query, history: chatbotHistory.slice(-8) }),
    });
    waiting.closest('.chatbot-message').remove();
    const resultBubble = appendChatMessage('bot', reply);
    chatbotHistory.push(
      { role: 'user', text: query },
      { role: 'assistant', text: reply },
    );
    chatbotHistory = chatbotHistory.slice(-8);
    for (const book of recommendations) appendChatBook(resultBubble, book);
  } catch (error) {
    waiting.closest('.chatbot-message').remove();
    appendChatMessage('bot', `I couldn’t get book suggestions right now. ${error.message}`);
  } finally {
    chatbotSend.disabled = false;
    chatbotSend.removeAttribute('aria-busy');
    chatbotInput.focus();
  }
});

bindForm('#issue-form', async (data, form) => {
  const result = await api('/api/loans', {
    method: 'POST',
    body: JSON.stringify(Object.fromEntries(data)),
  });
  form.reset();
  bookPage = 1;
  await Promise.all([loadLoans(), loadDashboard(), loadBooks(document.querySelector('#book-search').value)]);
  showNotice(`Book issued. Due ${formatDate(result.dueAt)}.`, 'success');
});

document.querySelector('#loans-table').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-return-loan]');
  if (!button) return;
  button.disabled = true;
  try {
    await api(`/api/loans/${button.dataset.returnLoan}/return`, { method: 'POST' });
    bookPage = 1;
    await Promise.all([loadLoans(), loadDashboard(), loadBooks(document.querySelector('#book-search').value)]);
    showNotice('Book return recorded.', 'success');
  } catch (error) {
    showNotice(error.message);
    button.disabled = false;
  }
});

document.querySelector('#books-table').addEventListener('change', async (event) => {
  const input = event.target.closest('.book-cover-input');
  if (!input || !input.files?.[0]) return;
  const data = new FormData();
  data.append('image', input.files[0]);
  try {
    await api(`/api/books/${input.dataset.bookId}/cover`, { method: 'POST', body: data });
    bookPage = 1;
    await loadBooks(document.querySelector('#book-search').value);
    showNotice('Book cover uploaded.', 'success');
  } catch (error) {
    showNotice(error.message);
    input.value = '';
  }
});

document.querySelector('#locations-table').addEventListener('change', async (event) => {
  const input = event.target.closest('.rack-image-input');
  if (!input || !input.files?.[0]) return;
  const data = new FormData();
  data.append('image', input.files[0]);
  try {
    await api(`/api/racks/${input.dataset.rackId}/image`, { method: 'POST', body: data });
    await loadLocations();
    showNotice('Rack photo uploaded.', 'success');
  } catch (error) {
    showNotice(error.message);
    input.value = '';
  }
});

const authErrorMessages = {
  google_not_configured: 'Google sign-in is not configured yet. Ask the administrator to set up Google OAuth.',
  google_failed: 'Google sign-in failed or was cancelled. Please try again.',
};
const authError = new URLSearchParams(window.location.search).get('authError');
if (authErrorMessages[authError]) {
  document.querySelector('#google-message').textContent = authErrorMessages[authError];
}

api('/api/auth/config')
  .then(({ googleConfigured }) => {
    if (!googleConfigured) {
      document.querySelector('#google-signin').hidden = true;
      document.querySelector('#google-message').textContent =
        'Google sign-in is not configured yet. Ask the administrator to set up Google OAuth.';
    }
  })
  .catch((error) => {
    document.querySelector('#google-message').textContent = error.message;
  });

api('/api/auth/me')
  .then(({ user }) => showApplication(user))
  .catch((error) => {
    if (error.message !== 'Sign in to continue.') loginMessage.textContent = error.message;
  });
