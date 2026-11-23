import { Page } from '@playwright/test';

/**
 * Injects an authenticated Super Admin session into localStorage
 * before React hydration, preventing redirect to /login.
 */
export async function injectSuperAdminSession(page: Page) {
  await page.addInitScript(() => {
    const session = {
      sessionId: 'sess_qa_automation_super_admin',
      token: 'qa-automation-staging-session-token',
      user: {
        id: 'usr_super_admin_001',
        employee_code: 'ABF-SUP-0001',
        mobile: '9876543210',
        full_name: 'Super Admin Officer',
        email: 'super_admin@abhinavbharat.org',
        status: 'active',
        first_login: false,
        created_at: new Date().toISOString(),
        roles: [
          {
            id: 'role-super-admin',
            key: 'SUPER_ADMIN',
            name: 'Super Admin',
            hierarchy_level: 1,
          },
        ],
      },
      activeRole: {
        id: 'role-super-admin',
        key: 'SUPER_ADMIN',
        name: 'Super Admin',
        hierarchy_level: 1,
      },
    };
    try {
      localStorage.setItem('maha_agri_auth_session', JSON.stringify(session));
      localStorage.setItem('maha_agri_active_role', JSON.stringify(session.activeRole));
      localStorage.setItem('maha_agri_auth_token', session.token);
    } catch (e) {
      console.warn('[qa-auth] failed setting localStorage session:', e);
    }
  });
}
