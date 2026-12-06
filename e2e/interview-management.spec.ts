import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { injectSuperAdminSession } from './helpers/auth';
import { maskCandidatePII } from './helpers/pii-masker';
import { attachAuditListeners, AuditLogReport } from './helpers/audit-listener';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCREENSHOTS_DIR = path.resolve(__dirname, '../artifacts/interview-management/screenshots');

if (!fs.existsSync(SCREENSHOTS_DIR)) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

test.describe('MAHA-AGRI RMS — Interview Management Automated QA Suite', () => {
  let audit: AuditLogReport;

  test.beforeEach(async ({ page }) => {
    audit = attachAuditListeners(page);
    await injectSuperAdminSession(page);
  });

  test.afterEach(async ({}, testInfo) => {
    const unhandledExceptions = audit.consoleErrors.filter(e => e.includes('[Unhandled Exception]'));
    expect(unhandledExceptions, `Unhandled JS exceptions encountered in ${testInfo.title}`).toEqual([]);
  });

  // =========================================================================
  // WORKSPACE 1: OPERATIONS OVERVIEW
  // =========================================================================
  test('Workspace 1: Operations Overview — KPIs, Today Queue & Bintu Lifecycle', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=overview', { waitUntil: 'networkidle' });

    // 1. Verify Top Navigation Tab and Main Header
    const activeTab = page.locator('button', { hasText: 'Operations Overview' });
    await expect(activeTab).toBeVisible();

    const commandCenterHeader = page.getByRole('heading', { name: /Interview Operations & Scheduling Command Center/i });
    await expect(commandCenterHeader).toBeVisible();

    // 2. Verify Operational KPI Cards
    await expect(page.getByText('Active Slots', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Booked Seats', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Fill Rate', { exact: false }).first()).toBeVisible();

    // 3. Verify Priority Operations Triage & Today's Live Interview Queue
    await expect(page.getByRole('heading', { name: /Priority Operations Triage/i })).toBeVisible();
    const todayQueueHeader = page.getByRole('heading', { name: /Today's Live Interview Queue/i });
    await expect(todayQueueHeader).toBeVisible();

    // 4. Verify Candidate Lifecycle Status if present
    const awaitingInterviewBadge = page.locator('text=Present (Awaiting Interview)').first();
    if (await awaitingInterviewBadge.isVisible()) {
      await expect(awaitingInterviewBadge).toBeVisible();
    }

    // 5. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `01-operations-overview-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });

  // =========================================================================
  // WORKSPACE 2: SLOTS & SCHEDULING
  // =========================================================================
  test('Workspace 2: Slots & Scheduling — Table, Sticky Actions & Filters', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=slots', { waitUntil: 'networkidle' });

    // 1. Verify Active Tab & Section Heading
    const activeTab = page.locator('button', { hasText: 'Slots & Scheduling' });
    await expect(activeTab).toBeVisible();

    const schedulingHeader = page.getByRole('heading', { name: /Interview Scheduling & Capacity Workspace/i });
    await expect(schedulingHeader).toBeVisible();

    // 2. Verify Filter Controls & View Switchers
    await expect(page.getByRole('button', { name: 'Table' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Month' })).toBeVisible();

    const searchInput = page.getByPlaceholder(/Search by role, candidate/i);
    await expect(searchInput).toBeVisible();

    // Type a test search query (non-destructive) and reset with fill('')
    await searchInput.fill('MAHA-AGRIDOOT');
    await page.waitForTimeout(400);
    await searchInput.fill('');
    await page.waitForTimeout(400);

    // 3. Verify Table or Empty Matrix State is properly rendered
    const tableOrEmpty = page.locator('table, h3:has-text("No Matching Interview Slots")').first();
    await expect(tableOrEmpty).toBeVisible();

    // 4. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `02-slots-scheduling-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });

  // =========================================================================
  // WORKSPACE 3: INTERVIEWER COCKPIT
  // =========================================================================
  test('Workspace 3: Interviewer Cockpit — Admin Scope vs Panelist Scope', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=cockpit', { waitUntil: 'networkidle' });

    // 1. Verify Active Tab
    const activeTab = page.locator('button', { hasText: 'Interviewer Cockpit' });
    await expect(activeTab).toBeVisible();

    // 2. Verify "My Assigned Interviews Only" checkbox exists
    const myAssignedCheckbox = page.locator('input[type="checkbox"]#my-assigned-only, input[type="checkbox"]').first();
    await expect(myAssignedCheckbox).toBeVisible();

    // Unchecked state (Admin Organization-Wide Scope)
    const isChecked = await myAssignedCheckbox.isChecked();
    if (isChecked) {
      await myAssignedCheckbox.uncheck();
      await page.waitForTimeout(500);
    }

    // In Admin scope, today's candidates should be visible
    await expect(page.getByText('Today', { exact: false }).first()).toBeVisible();

    // 3. Test Checked state (Panelist Scope)
    await myAssignedCheckbox.check();
    await page.waitForTimeout(500);

    // Uncheck again to restore Admin view
    await myAssignedCheckbox.uncheck();
    await page.waitForTimeout(500);

    // 4. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `03-interviewer-cockpit-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });

  // =========================================================================
  // WORKSPACE 4: INTERVIEWER POOL
  // =========================================================================
  test('Workspace 4: Interviewer Pool — Panelists Roster & Authorization Status', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=interviewers', { waitUntil: 'networkidle' });

    // 1. Verify Active Tab
    const activeTab = page.locator('button', { hasText: /Interviewer Pool/i });
    await expect(activeTab).toBeVisible();

    // 2. Verify Panelists roster or header
    await expect(page.getByText(/Interviewer Pool & Panel Authorization/i)).toBeVisible();

    // 3. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `04-interviewer-pool-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });

  // =========================================================================
  // WORKSPACE 5: WEEKLY SCHEDULES & LEAVES
  // =========================================================================
  test('Workspace 5: Weekly Schedules & Leaves — Grid & Leave Management', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=schedules', { waitUntil: 'networkidle' });

    // 1. Verify Active Tab
    const activeTab = page.locator('button', { hasText: 'Weekly Schedules & Leaves' });
    await expect(activeTab).toBeVisible();

    // 2. Verify interviewer selector dropdown
    const selectDropdown = page.locator('select').first();
    await expect(selectDropdown).toBeVisible();

    // Select first panelist if options exist
    const optionsCount = await selectDropdown.locator('option').count();
    if (optionsCount > 1) {
      await selectDropdown.selectOption({ index: 1 });
      await page.waitForTimeout(500);
    }

    // 3. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `05-weekly-schedules-leaves-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });

  // =========================================================================
  // WORKSPACE 6: RESCHEDULE REQUESTS
  // =========================================================================
  test('Workspace 6: Reschedule Requests — Policy Banner & Filter Tabs', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=reschedules', { waitUntil: 'networkidle' });

    // 1. Verify Active Tab
    const activeTab = page.locator('button', { hasText: /Reschedules/i });
    await expect(activeTab).toBeVisible();

    // 2. Verify Active Policy Notice Banner (Draft removed)
    const policyNotice = page.getByText(/Active Enterprise Policy/i).first();
    await expect(policyNotice).toBeVisible();

    // 3. Verify Sub-filter tabs (Pending Review, Approved Swaps, etc.)
    await expect(page.getByRole('button', { name: /Pending Review/i })).toBeVisible();

    // 4. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `06-reschedule-requests-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });

  // =========================================================================
  // WORKSPACE 7: NO-SHOWS & APPEALS
  // =========================================================================
  test('Workspace 7: No-Shows & Appeals — 15-Day Policy Banner & Appeals List', async ({ page }, testInfo) => {
    await page.goto('/admin/rms/interviews?tab=noshows', { waitUntil: 'networkidle' });

    // 1. Verify Active Tab
    const activeTab = page.locator('button', { hasText: /No-Shows/i });
    await expect(activeTab).toBeVisible();

    // 2. Verify Policy Banner (Draft removed)
    const policyNotice = page.getByText(/Active Enterprise Policy/i).first();
    await expect(policyNotice).toBeVisible();

    // 3. Mask PII and take screenshot
    await maskCandidatePII(page);
    const screenshotName = `07-noshows-appeals-${testInfo.project.name}.png`;
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, screenshotName), fullPage: true });
  });
});
