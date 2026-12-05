import { test, expect } from '@playwright/test';
import { login, PB, sessionFor, setRole, superuserToken } from './helpers';
import { accessEventLabels, copy, labels } from '../../src/lib/labels';

const row = (page: import('@playwright/test').Page, name: string) => page.getByTestId('manifest-person').filter({ hasText: name });

async function openManifest(page: import('@playwright/test').Page, conductor: string) {
  await sessionFor(conductor, true);
  await login(page, conductor, 'admin-test-password');
  await page.goto('/crew/access');
}

test('the Manifest lists name and email and changes a role from the edit window', async ({ page }) => {
  const crew = await sessionFor('E2E Manifest Crew');
  await openManifest(page, 'E2E Manifest Conductor');
  const person = row(page, 'E2E Manifest Crew');
  await expect(person).toContainText(String(crew.record.email));
  await expect(page.getByRole('heading', { name: /recent requests/i })).toHaveCount(0);
  await expect(person.getByTestId('person-status')).toContainText(copy.roleCrew);
  await expect(row(page, 'E2E Manifest Conductor').getByTestId('person-status')).toContainText(labels.admin);

  await person.getByTestId('edit-person').click();
  await expect(page.getByTestId('person-role')).toHaveValue('crew');
  await page.getByTestId('person-role').selectOption('trainspotter');
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-window')).toHaveCount(0);
  await expect(person.getByTestId('person-status')).toContainText(copy.roleTrainspotter);
  await expect(page.getByTestId('log-row').filter({ hasText: accessEventLabels.role_changed }).filter({ hasText: 'E2E Manifest Crew' })).toContainText('Crew → Trainspotter');
});

test('the edit button opens name, fixed email, role dropdown with its hint, and Mute', async ({ page }) => {
  const rider = await sessionFor('E2E Edit Rider');
  await openManifest(page, 'E2E Edit Conductor');
  await row(page, 'E2E Edit Rider').getByTestId('edit-person').click();
  await expect(page.getByTestId('person-name')).toHaveValue('E2E Edit Rider');
  await expect(page.getByTestId('person-email')).toHaveValue(String(rider.record.email));
  await expect(page.getByTestId('person-email')).toHaveAttribute('readonly', '');
  await expect(page.getByTestId('person-role-hint')).toHaveText(copy.roleCrewHint);
  await page.getByTestId('person-role').selectOption('trainspotter');
  await expect(page.getByTestId('person-role-hint')).toHaveText(copy.roleTrainspotterHint);
  await expect(page.getByTestId('role-option-mute')).toBeVisible();
  await page.getByTestId('person-role').selectOption('put_off');
  await expect(page.getByTestId('person-role-hint')).toHaveText(copy.rolePutOffHint);
  await expect(page.getByTestId('role-option-mute')).toHaveCount(0);
});

test('renaming someone updates the Manifest and the access log shows the rename', async ({ page }) => {
  await sessionFor('E2E Rename Rider');
  await openManifest(page, 'E2E Rename Conductor');
  await row(page, 'E2E Rename Rider').getByTestId('edit-person').click();
  await page.getByTestId('person-name').fill('E2E Renamed Rider');
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-window')).toHaveCount(0);
  await expect(row(page, 'E2E Renamed Rider')).toBeVisible();
  await expect(row(page, 'E2E Rename Rider')).toHaveCount(0);
  await expect(page.getByTestId('log-row').filter({ hasText: accessEventLabels.name_changed }).filter({ hasText: 'E2E Renamed Rider' }).first()).toContainText('E2E Rename Rider');
});

test('a taken name shows the server message inline and saves nothing', async ({ page }) => {
  await sessionFor('E2E Taken Rider');
  await sessionFor('E2E Taken Other');
  await openManifest(page, 'E2E Taken Conductor');
  await row(page, 'E2E Taken Rider').getByTestId('edit-person').click();
  await page.getByTestId('person-name').fill('E2E Taken Other');
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-error')).toHaveText('That name is taken.');
  await expect(page.getByTestId('person-window')).toBeVisible();
  await page.getByTestId('person-cancel').click();
  await expect(row(page, 'E2E Taken Rider')).toBeVisible();
});

test('the Conductor renames themselves: no role or Mute; Your ticket shows the new name and keeps it', async ({ page }) => {
  await openManifest(page, 'E2E Self Conductor');
  await row(page, 'E2E Self Conductor').getByTestId('edit-person').click();
  await expect(page.getByTestId('person-role')).toHaveCount(0);
  await expect(page.getByTestId('role-option-mute')).toHaveCount(0);
  await page.getByTestId('person-name').fill('E2E Self Boss');
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-window')).toHaveCount(0);
  await expect(row(page, 'E2E Self Boss')).toBeVisible();
  await page.getByTestId('menu').click();
  await page.getByTestId('menu-account').click();
  await expect(page.getByTestId('account-name')).toHaveValue('E2E Self Boss');
  await page.getByTestId('account-save').click();
  await expect(page.getByTestId('account-note')).toHaveText(copy.saved);
  await expect(page.getByTestId('account-name')).toHaveValue('E2E Self Boss');
});

test('another Conductor row has the edit button but no role or Mute', async ({ page }) => {
  await sessionFor('E2E Peer Conductor', true);
  await openManifest(page, 'E2E Peer Boss');
  await row(page, 'E2E Peer Conductor').getByTestId('edit-person').click();
  await expect(page.getByTestId('person-name')).toHaveValue('E2E Peer Conductor');
  await expect(page.getByTestId('person-role')).toHaveCount(0);
});

test('the edit window is a modal: Cancel and Escape save nothing, and each person opens on their own role', async ({ page }) => {
  const rider = await sessionFor('E2E Cancel Rider');
  const spotter = await sessionFor('E2E Cancel Spotter');
  await setRole(String(rider.record.id), 'crew');
  await setRole(String(spotter.record.id), 'trainspotter');
  await openManifest(page, 'E2E Cancel Conductor');
  const window = page.getByTestId('person-window');
  await row(page, 'E2E Cancel Rider').getByTestId('edit-person').click();
  await expect(page.getByTestId('person-role')).toHaveValue('crew');
  await expect(window.locator(':focus')).toHaveCount(1);
  await page.getByTestId('person-role').selectOption('trainspotter');
  await page.getByTestId('person-cancel').click();
  await expect(window).toHaveCount(0);
  const saved = await (await fetch(`${PB}/api/collections/users/records/${rider.record.id}`, { headers: { Authorization: await superuserToken() } })).json();
  expect(saved.role).toBe('crew');

  await row(page, 'E2E Cancel Spotter').getByTestId('edit-person').click();
  await expect(window).toContainText('E2E Cancel Spotter');
  await expect(page.getByTestId('person-role')).toHaveValue('trainspotter');
  await page.getByTestId('person-role').selectOption('put_off');
  await page.keyboard.press('Escape');
  await expect(window).toHaveCount(0);

  await row(page, 'E2E Cancel Rider').getByTestId('edit-person').click();
  await expect(window).toContainText('E2E Cancel Rider');
  await expect(page.getByTestId('person-role')).toHaveValue('crew');
});

test('Put off asks for confirmation; declining saves nothing and keeps the window open', async ({ page }) => {
  await sessionFor('E2E Putoff Edit Rider');
  await openManifest(page, 'E2E Putoff Edit Conductor');
  await row(page, 'E2E Putoff Edit Rider').getByTestId('edit-person').click();
  await page.getByTestId('person-role').selectOption('put_off');
  page.once('dialog', (d) => { expect(d.message()).toBe(copy.rolePutOffConfirm); void d.dismiss(); });
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-window')).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-window')).toHaveCount(0);
  await expect(row(page, 'E2E Putoff Edit Rider').getByTestId('person-status')).toContainText(copy.rolePutOff);
});

test('a save that fails shows inline', async ({ page }) => {
  const rider = await sessionFor('E2E Vanishing Rider');
  await openManifest(page, 'E2E Vanishing Conductor');
  await row(page, 'E2E Vanishing Rider').getByTestId('edit-person').click();
  const del = await fetch(`${PB}/api/collections/users/records/${rider.record.id}`, { method: 'DELETE', headers: { Authorization: await superuserToken() } });
  expect(del.status).toBe(204);
  await page.getByTestId('person-role').selectOption('trainspotter');
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-error')).toBeVisible();
  await expect(page.getByTestId('person-window')).toBeVisible();
});
