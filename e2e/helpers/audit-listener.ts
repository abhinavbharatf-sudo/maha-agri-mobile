import { Page } from '@playwright/test';

export interface AuditLogReport {
  consoleErrors: string[];
  consoleWarnings: string[];
  failedRequests: { url: string; status: number; method: string }[];
}

export function attachAuditListeners(page: Page): AuditLogReport {
  const report: AuditLogReport = {
    consoleErrors: [],
    consoleWarnings: [],
    failedRequests: [],
  };

  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') {
      // Ignore known benign third-party or browser font metrics warnings if any
      if (!text.includes('Download the React DevTools') && !text.includes('favicon.ico')) {
        report.consoleErrors.push(text);
      }
    } else if (msg.type() === 'warning') {
      report.consoleWarnings.push(text);
    }
  });

  page.on('pageerror', (err) => {
    report.consoleErrors.push(`[Unhandled Exception] ${err.message}\n${err.stack || ''}`);
  });

  page.on('response', (res) => {
    if (res.status() >= 400) {
      report.failedRequests.push({
        url: res.url(),
        status: res.status(),
        method: res.request().method(),
      });
    }
  });

  return report;
}
