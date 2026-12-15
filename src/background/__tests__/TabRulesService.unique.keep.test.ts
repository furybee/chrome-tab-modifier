import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TabRulesService } from '../TabRulesService';
import type { Rule } from '../../common/types';

const mockChrome = {
	tabs: {
		query: vi.fn(),
		remove: vi.fn(),
		update: vi.fn(),
	},
	windows: { update: vi.fn() },
	scripting: { executeScript: vi.fn() },
	runtime: { lastError: undefined },
};

// @ts-expect-error - partial mock of the chrome global
global.chrome = mockChrome;

vi.mock('../../common/storage', () => ({
	_getRuleFromUrl: vi.fn(),
}));

import { _getRuleFromUrl } from '../../common/storage';

const tab = (id: number, url: string, extra: Partial<chrome.tabs.Tab> = {}) =>
	({ id, url, windowId: 1, ...extra }) as chrome.tabs.Tab;

const ruleOf = (unique_keep?: 'new' | 'existing', url_matcher: string | null = null) =>
	({
		id: 'r',
		detection: 'CONTAINS',
		url_fragment: 'example.com',
		tab: { unique: true, unique_keep, url_matcher },
	}) as unknown as Rule;

const run = (
	service: TabRulesService,
	rule: Rule,
	tabs: chrome.tabs.Tab[],
	current: chrome.tabs.Tab
) => {
	mockChrome.tabs.query.mockImplementation((_q: any, cb: any) => cb(tabs));
	return service.handleSetUnique({ url_fragment: rule.url_fragment, rule }, current);
};

describe('TabRulesService - unique: keep the existing tab (#588)', () => {
	let service: TabRulesService;

	beforeEach(() => {
		service = new TabRulesService();
		vi.clearAllMocks();
		mockChrome.scripting.executeScript.mockResolvedValue([]);
		mockChrome.tabs.remove.mockResolvedValue(undefined);
		mockChrome.tabs.update.mockResolvedValue(undefined);
		mockChrome.windows.update.mockResolvedValue(undefined);
		vi.mocked(_getRuleFromUrl).mockImplementation(async (url: string) =>
			url.includes('example.com') ? ruleOf() : undefined
		);
	});

	it('navigates the existing tab to the new URL, focuses it and closes the new tab', async () => {
		const existing = tab(1, 'https://example.com/a', { pinned: true, windowId: 7 });
		const created = tab(2, 'https://example.com/b');

		await run(service, ruleOf('existing'), [existing, created], created);

		expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);
		expect(mockChrome.tabs.remove).toHaveBeenCalledWith(2);
		expect(mockChrome.tabs.update).toHaveBeenCalledWith(1, {
			active: true,
			url: 'https://example.com/b',
		});
		expect(mockChrome.windows.update).toHaveBeenCalledWith(7, { focused: true });
	});

	it('closes the new tab before navigating the kept one, so they cannot swap back', async () => {
		const existing = tab(1, 'https://example.com/a');
		const created = tab(2, 'https://example.com/b');

		await run(service, ruleOf('existing'), [existing, created], created);

		expect(mockChrome.tabs.remove.mock.invocationCallOrder[0]).toBeLessThan(
			mockChrome.tabs.update.mock.invocationCallOrder[0]
		);
	});

	it('does not reload the kept tab when the URL is the same', async () => {
		const existing = tab(1, 'https://example.com/a');
		const created = tab(2, 'https://example.com/a');

		await run(service, ruleOf('existing'), [existing, created], created);

		expect(mockChrome.tabs.update).toHaveBeenCalledWith(1, { active: true });
		expect(mockChrome.tabs.remove).toHaveBeenCalledWith(2);
	});

	it('keeps the pinned tab among several duplicates and closes the others', async () => {
		const first = tab(1, 'https://example.com/1');
		const pinned = tab(2, 'https://example.com/2', { pinned: true });
		const created = tab(3, 'https://example.com/3');

		await run(service, ruleOf('existing'), [first, pinned, created], created);

		expect(mockChrome.tabs.update).toHaveBeenCalledWith(
			2,
			expect.objectContaining({ active: true })
		);
		const closed = mockChrome.tabs.remove.mock.calls.map((c) => c[0]).sort();
		expect(closed).toEqual([1, 3]);
	});

	it('does nothing when there is no duplicate', async () => {
		const only = tab(1, 'https://example.com/a');

		await run(service, ruleOf('existing'), [only, tab(2, 'https://other.com')], only);

		expect(mockChrome.tabs.remove).not.toHaveBeenCalled();
		expect(mockChrome.tabs.update).not.toHaveBeenCalled();
	});

	it('only treats tabs with the same captured values as duplicates (url_matcher)', async () => {
		const rule = ruleOf('existing', 'example\\.com/issues/(\\d+)');
		rule.url_fragment = 'example\\.com/issues/\\d+';
		const issue1 = tab(1, 'https://example.com/issues/1');
		const issue2 = tab(2, 'https://example.com/issues/2');
		const issue1Again = tab(3, 'https://example.com/issues/1#comment');

		await run(service, rule, [issue1, issue2, issue1Again], issue1Again);

		expect(mockChrome.tabs.remove).toHaveBeenCalledTimes(1);
		expect(mockChrome.tabs.remove).toHaveBeenCalledWith(3);
		expect(mockChrome.tabs.update).toHaveBeenCalledWith(1, {
			active: true,
			url: 'https://example.com/issues/1#comment',
		});
	});

	it('keeps the newest tab by default, as before', async () => {
		const existing = tab(1, 'https://example.com/a', { pinned: true });
		const created = tab(2, 'https://example.com/b');

		await run(service, ruleOf(), [existing, created], created);

		expect(mockChrome.tabs.remove).toHaveBeenCalledWith(1);
		expect(mockChrome.tabs.remove).not.toHaveBeenCalledWith(2);
		expect(mockChrome.tabs.update).not.toHaveBeenCalled();
	});

	it('keeps the newest tab when unique_keep is "new"', async () => {
		const existing = tab(1, 'https://example.com/a');
		const created = tab(2, 'https://example.com/b');

		await run(service, ruleOf('new'), [existing, created], created);

		expect(mockChrome.tabs.remove).toHaveBeenCalledWith(1);
		expect(mockChrome.tabs.update).not.toHaveBeenCalled();
	});
});
