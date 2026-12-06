import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { injectSuperAdminSession } from './helpers/auth';
import { maskCandidatePII } from './helpers/pii-masker';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCREENSHOTS_DIR = path.resolve(__dirname, '../artifacts/hr-workflow-master/screenshots');

if (!fs.existsSync(SCREENSHOTS_DIR)) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

test.describe('MAHA-AGRI RMS — HR-Controlled Master Workflow Staging E2E', () => {
  test('Admin Jobs Editor: Fee Types, Exemptions, Booking Window & Mode A-before-B UI', async ({ page }, testInfo) => {
    await injectSuperAdminSession(page);
    await page.goto('/admin/rms/jobs', { waitUntil: 'networkidle' });

    const editBtn = page.getByRole('button', { name: /Edit/i }).first();
    if (await editBtn.isVisible().catch(() => false)) {
      await editBtn.click();
    } else {
      await page.getByRole('button', { name: /New Position|Add Position|Create Job/i }).first().click();
    }

    // Position Setup: Application Type & Fee Exemption controls
    await expect(page.getByText(/Application Type & Fee Configuration/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Free \(₹0\)/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Paid Application/i })).toBeVisible();
    await expect(page.getByText(/Booking Window Start Date/i)).toBeVisible();
    await expect(page.getByText(/Invitation Validity \(Days\)/i)).toBeVisible();

    await maskCandidatePII(page);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, `job-editor-fees-${testInfo.project.name}.png`),
      fullPage: true,
    });

    // Workflow & Badges tab: Mode A rendered left/first, Mode B right/second
    await page.getByRole('button', { name: /3\. Workflow & Badges/i }).click();
    const modeAButton = page.getByText(/Mode A: Direct Interview Booking/i).first();
    const modeBButton = page.getByText(/Mode B: HR Application Screening/i).first();
    await expect(modeAButton).toBeVisible();
    await expect(modeBButton).toBeVisible();

    const boxA = await modeAButton.boundingBox();
    const boxB = await modeBButton.boundingBox();
    if (boxA && boxB) {
      expect(boxA.x).toBeLessThan(boxB.x);
    }

    await maskCandidatePII(page);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, `job-editor-modes-${testInfo.project.name}.png`),
      fullPage: true,
    });
  });

  test('Admin Applications: On Hold Filter Pill, Fee Badges & Hybrid Bulk Migration Modal', async ({ page }, testInfo) => {
    await injectSuperAdminSession(page);
    await page.goto('/admin/rms/applications', { waitUntil: 'networkidle' });

    await expect(page.getByRole('button', { name: /All Applications/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^On Hold/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Bulk Mode Migration/i })).toBeVisible();

    await page.getByRole('button', { name: /Bulk Mode Migration/i }).click();
    await expect(page.getByText(/Hybrid Job Workflow Migration/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Preview Eligible Impact/i })).toBeVisible();

    await maskCandidatePII(page);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, `applications-bulk-migration-${testInfo.project.name}.png`),
      fullPage: true,
    });
  });

  test('Admin Reschedules & No-Shows: Live Active Enterprise Policy Banners', async ({ page }) => {
    await injectSuperAdminSession(page);
    await page.goto('/admin/rms/interviews?tab=reschedules', { waitUntil: 'networkidle' });
    await expect(page.getByText(/Active Enterprise Policy/i)).toBeVisible();
    await expect(page.getByText(/Draft.*Pending Administrative Approval/i)).toHaveCount(0);

    await page.goto('/admin/rms/interviews?tab=noshows', { waitUntil: 'networkidle' });
    await expect(page.getByText(/Active Enterprise Policy/i)).toBeVisible();
    await expect(page.getByText(/Draft.*Pending Administrative Approval/i)).toHaveCount(0);
  });
});
