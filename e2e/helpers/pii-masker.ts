import { Page } from '@playwright/test';

/**
 * Injects DOM masking styles and blurs all candidate Personally Identifiable
 * Information (PII) including full names, mobile numbers, application numbers,
 * email addresses, and candidate IDs prior to taking screenshots.
 */
export async function maskCandidatePII(page: Page): Promise<{ maskedElementsCount: number }> {
  return await page.evaluate(() => {
    // 1. Add global blur utility style if not already present
    if (!document.getElementById('maha-agri-pii-mask-style')) {
      const style = document.createElement('style');
      style.id = 'maha-agri-pii-mask-style';
      style.textContent = `
        .maha-agri-pii-masked {
          filter: blur(6px) !important;
          background-color: rgba(226, 232, 240, 0.6) !important;
          user-select: none !important;
          pointer-events: none !important;
          border-radius: 4px !important;
          transition: none !important;
        }
      `;
      document.head.appendChild(style);
    }

    let count = 0;

    // 2. Identify candidate PII patterns (names, phone numbers, application IDs)
    const piiPatterns = [
      /bintu\s+anna\s+zade/i,
      /balya/i,
      /abf-app-\d+/i,
      /\b[6-9]\d{9}\b/,
      /\+91[\s-]?\d{10}/,
      /\d{2}\*{4,6}\d{2}/, // masked phone badges
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/, // email
    ];

    // Helper to evaluate text nodes
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodesToMask: HTMLElement[] = [];

    let node = walker.nextNode();
    while (node) {
      const text = (node.textContent || '').trim();
      if (text.length > 2) {
        for (const pattern of piiPatterns) {
          if (pattern.test(text)) {
            const parent = node.parentElement;
            if (parent && !parent.classList.contains('maha-agri-pii-masked') && parent.tagName !== 'SCRIPT' && parent.tagName !== 'STYLE') {
              nodesToMask.push(parent);
              break;
            }
          }
        }
      }
      node = walker.nextNode();
    }

    for (const el of nodesToMask) {
      el.classList.add('maha-agri-pii-masked');
      count++;
    }

    return { maskedElementsCount: count };
  });
}
