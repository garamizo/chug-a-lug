import { expect, it } from 'vitest';
import { nameFilter } from '../../src/routes/ideas/nameFilter';

it.each([
  ['  ', 'Two Brothers Roundhouse'],
  ['GIORDANOS', 'Giordano’s'],
  ['cafe', 'Café Jumping Bean'],
  ['orange and brew', 'Orange & Brew'],
  ['donuts stan', 'Stan’s Donuts & Coffee'],
  ['round house', 'Two Brothers Roundhouse'],
  ['roundhouse', 'Round House'],
  ['broth', 'Two Brothers Roundhouse'],
  ['giordnaos', 'Giordano’s'],
  ['giordno', 'Giordano’s'],
  ['rounddhouse', 'Two Brothers Roundhouse'],
  ['two broters', 'Two Brothers Roundhouse'],
  ['starbuks', 'Starbucks'],
  ['roatdhose', 'Roadhouse'],
])('matches "%s" in %s', (query, name) => {
  expect(nameFilter(query)(name)).toBe(true);
});

it.each([
  ['bar', 'Coffee Bay'],
  ['pizza sushi', 'Pizza Palace'],
  ['roundhouse', 'The Corner House'],
  ['giordnaos', 'George’s Tavern'],
  ['a'.repeat(100), 'Aurora']
])('does not match "%s" in %s', (query, name) => {
  expect(nameFilter(query)(name)).toBe(false);
});
