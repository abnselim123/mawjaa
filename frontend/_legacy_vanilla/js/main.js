/**
 * Mawja (موجة) — Global Application Logic
 * Navigation, Modal controls, Toast dispatcher, and Page initialization
 */

document.addEventListener('DOMContentLoaded', async () => {
  // 1. Initialize i18n
  if (window.i18n) {
    await window.i18n.init();
  }

  // 2. Initialize Animations
  if (window.animations) {
    window.animations.init();
  }

  // 3. Navbar scroll listener
  const header = document.querySelector('.site-header');
  if (header) {
    window.addEventListener('scroll', () => {
      if (window.scrollY > 20) {
        header.classList.add('scrolled');
      } else {
        header.classList.remove('scrolled');
      }
    }, { passive: true });
  }

  // 4. Mobile navigation toggle
  const mobileToggle = document.querySelector('.mobile-nav-toggle');
  const navMenu = document.querySelector('.nav-menu');
  if (mobileToggle && navMenu) {
    mobileToggle.addEventListener('click', () => {
      const isOpen = navMenu.classList.toggle('open');
      mobileToggle.setAttribute('aria-expanded', isOpen);
    });

    // Close when clicking outside
    document.addEventListener('click', (e) => {
      if (!navMenu.contains(e.target) && !mobileToggle.contains(e.target)) {
        navMenu.classList.remove('open');
        mobileToggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // 5. Global Modal & Toast helper listeners
  bindModalTriggers();
  setupToastContainer();
  renderNavAuth();

  window.addEventListener('mawja:languageChanged', () => {
    renderNavAuth();
  });
});

function renderNavAuth() {
  const authSlots = document.querySelectorAll('.nav-auth-slot');
  if (!authSlots.length) return;

  const rawUser = localStorage.getItem('mawja_user');
  let user = null;
  if (rawUser) {
    try { user = JSON.parse(rawUser); } catch (e) { user = null; }
  }

  const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;

  authSlots.forEach(slot => {
    if (user && user.role) {
      const roleKey = user.role.charAt(0).toUpperCase() + user.role.slice(1);
      const roleLabel = window.i18n ? window.i18n.t(`auth.badge${roleKey}`) : roleKey;
      const badgeClass = `badge-role-${user.role}`;

      slot.innerHTML = `
        <div class="nav-user-profile">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>
          </svg>
          <span style="font-weight:600;">${user.name || (isAr ? 'المستخدم' : 'User')}</span>
          <span class="nav-user-badge ${badgeClass}">${roleLabel}</span>
          <button type="button" class="nav-logout-btn" title="${isAr ? 'تسجيل الخروج' : 'Sign Out'}" onclick="logoutUser()">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
              <path d="M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z"/>
            </svg>
          </button>
        </div>
      `;
    } else {
      const loginText = window.i18n ? window.i18n.t('nav.login') : 'Sign In';
      slot.innerHTML = `
        <a href="login.html" class="nav-login-btn">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>
          </svg>
          <span>${loginText}</span>
        </a>
      `;
    }
  });
}

function logoutUser() {
  const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
  localStorage.removeItem('mawja_user');
  renderNavAuth();
  showToast(
    isAr ? 'تم تسجيل الخروج' : 'Signed Out',
    isAr ? 'تم تسجيل الخروج بنجاح من حسابك' : 'You have been signed out successfully.',
    'info'
  );
}

window.renderNavAuth = renderNavAuth;
window.logoutUser = logoutUser;

function bindModalTriggers() {
  // Close modals on [data-close-modal]
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) {
      const modal = closeBtn.closest('.modal-overlay');
      if (modal) {
        modal.classList.remove('active');
        document.body.style.overflow = '';
      }
    }
  });

  // Close when clicking overlay backdrop
  document.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-overlay')) {
      e.target.classList.remove('active');
      document.body.style.overflow = '';
    }
  });
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }
}

function setupToastContainer() {
  if (!document.querySelector('.toast-container')) {
    const container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
}

/**
 * Show a toast notification
 * @param {string} title
 * @param {string} message
 * @param {'info'|'success'|'danger'|'warning'} type
 * @param {number} duration
 */
function showToast(title, message, type = 'info', duration = 4500) {
  let container = document.querySelector('.toast-container');
  if (!container) {
    setupToastContainer();
    container = document.querySelector('.toast-container');
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'alert');

  const iconSvg = type === 'danger'
    ? `<svg class="toast-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>`
    : type === 'success'
    ? `<svg class="toast-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>`
    : `<svg class="toast-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>`;

  toast.innerHTML = `
    ${iconSvg}
    <div class="toast-content">
      <div class="toast-title">${title}</div>
      <div class="toast-message">${message}</div>
    </div>
    <button type="button" class="toast-close" aria-label="Close notification" title="Close">&times;</button>
  `;

  container.appendChild(toast);

  // Trigger smooth entrance
  requestAnimationFrame(() => {
    toast.classList.add('toast-show');
  });

  let isDismissed = false;
  let autoTimer = null;

  const dismissToast = () => {
    if (isDismissed) return;
    isDismissed = true;
    if (autoTimer) clearTimeout(autoTimer);

    toast.classList.remove('toast-show');
    toast.classList.add('toast-hiding');
    toast.style.opacity = '0';
    toast.style.pointerEvents = 'none';

    // Guaranteed removal: trigger on transitionend OR fallback timeout after 250ms
    let hasRemoved = false;
    const safeRemove = () => {
      if (!hasRemoved) {
        hasRemoved = true;
        if (toast.parentNode) {
          toast.remove();
        }
      }
    };

    toast.addEventListener('transitionend', safeRemove, { once: true });
    setTimeout(safeRemove, 250);
  };

  const closeBtn = toast.querySelector('.toast-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dismissToast();
    });
  }

  if (duration > 0) {
    autoTimer = setTimeout(dismissToast, duration);
  }
}

// Global exposure
window.openModal = openModal;
window.closeModal = closeModal;
window.showToast = showToast;

