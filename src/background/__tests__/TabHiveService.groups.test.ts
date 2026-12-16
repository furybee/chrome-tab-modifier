import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TabHiveService } from '../TabHiveService';
import type { Group, TabModifierSettings } from '../../common/types';

const mockChrome = {
	tabs: { query: vi.fn(), remove: vi.fn() },
	tabGroups: { get: vi.fn() },
	storage: { local: { get: vi.fn(), set: vi.fn() } },
	alarms: { clear: vi.fn(), create: vi.fn() },
};

// @ts-expect-error - partial mock of the chrome global
global.chrome = mockChrome;

vi.mock('../../common/storage', () => ({
	_getStorageAsync: vi.fn(),
}));

import { _getStorageAsync } from '../../common/storage';

const ZW = '​';

const group = (id: string, title: string, exclude?: boolean): Group => ({
	id,
	title: title + ZW,
	color: 'blue',
	collapsed: false,
	exclude_from_auto_close: exclude,
});

const settingsWith = (groups: Group[]) =>
	({
		rules: [],
		groups,
		settings: { auto_close_enabled: true, auto_close_timeout: 30, tab_hive_reject_list: [] },
	}) as unknown as TabModifierSettings;

const tab = (id: number, groupId = -1, extra: Partial<chrome.tabs.Tab> = {}) =>
	({
		id,
		groupId,
		url: `https://site${id}.com/`,
		title: `t${id}`,
		active: false,
		...extra,
	}) as chrome.tabs.Tab;

// Chrome groups: id -> title (as set by Tabee: the Tabee title, invisible char included)
const chromeGroups: Record<number, string> = { 10: 'Keep' + ZW, 11: 'Work' + ZW, 12: 'Hand-made' };

describe('TabHiveService - groups excluded from auto-close (#587)', () => {
	let service: TabHiveService;

	// Check twice: the first pass starts tracking tabs, the second finds them inactive
	const runChecks = async () => {
		vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
		await service.checkAndCloseInactiveTabs();
		vi.spyOn(Date, 'now').mockReturnValue(1_000_000 + 31 * 60_000);
		await service.checkAndCloseInactiveTabs();
	};

	beforeEach(() => {
		service = new TabHiveService();
		vi.clearAllMocks();
		vi.restoreAllMocks();
		mockChrome.tabs.remove.mockResolvedValue(undefined);
		mockChrome.storage.local.get.mockImplementation((_k: any, cb: any) => cb?.({}));
		mockChrome.storage.local.set.mockImplementation((_o: any, cb: any) => cb?.());
		mockChrome.tabGroups.get.mockImplementation(async (id: number) => {
			if (!(id in chromeGroups)) throw new Error('No group');
			return { id, title: chromeGroups[id] };
		});
	});

	const closedIds = () => mockChrome.tabs.remove.mock.calls.map((c) => c[0]).sort();

	it('closes inactive tabs of a group that is not excluded, and ungrouped tabs', async () => {
		vi.mocked(_getStorageAsync).mockResolvedValue(
			settingsWith([group('k', 'Keep', true), group('w', 'Work', false)])
		);
		mockChrome.tabs.query.mockResolvedValue([tab(1), tab(2, 11)]);

		await runChecks();

		expect(closedIds()).toEqual([1, 2]);
	});

	it('never closes the tabs of an excluded group', async () => {
		vi.mocked(_getStorageAsync).mockResolvedValue(
			settingsWith([group('k', 'Keep', true), group('w', 'Work', false)])
		);
		mockChrome.tabs.query.mockResolvedValue([tab(1), tab(2, 10), tab(3, 10), tab(4, 11)]);

		await runChecks();

		expect(closedIds()).toEqual([1, 4]);
	});

	it('looks each Chrome group up only once per check', async () => {
		vi.mocked(_getStorageAsync).mockResolvedValue(settingsWith([group('k', 'Keep', true)]));
		mockChrome.tabs.query.mockResolvedValue([tab(2, 10), tab(3, 10), tab(4, 10)]);

		await service.checkAndCloseInactiveTabs();

		expect(mockChrome.tabGroups.get).toHaveBeenCalledTimes(1);
	});

	it('does not call the groups API when no group is excluded', async () => {
		vi.mocked(_getStorageAsync).mockResolvedValue(settingsWith([group('w', 'Work')]));
		mockChrome.tabs.query.mockResolvedValue([tab(2, 11)]);

		await runChecks();

		expect(mockChrome.tabGroups.get).not.toHaveBeenCalled();
		expect(closedIds()).toEqual([2]);
	});

	it('matches the Chrome group title with or without the invisible character', async () => {
		const noSuffix = { ...group('k', 'Keep', true), title: 'Keep' };
		vi.mocked(_getStorageAsync).mockResolvedValue(settingsWith([noSuffix]));
		mockChrome.tabs.query.mockResolvedValue([tab(2, 10)]);

		await runChecks();

		expect(closedIds()).toEqual([]);
	});

	it('closes tabs of a Chrome group that no longer exists', async () => {
		vi.mocked(_getStorageAsync).mockResolvedValue(settingsWith([group('k', 'Keep', true)]));
		mockChrome.tabs.query.mockResolvedValue([tab(5, 99)]);

		await runChecks();

		expect(closedIds()).toEqual([5]);
	});

	it('still works with groups saved before the setting existed', async () => {
		const legacy = { id: 'l', title: 'Keep' + ZW, color: 'blue', collapsed: false } as Group;
		vi.mocked(_getStorageAsync).mockResolvedValue(settingsWith([legacy]));
		mockChrome.tabs.query.mockResolvedValue([tab(2, 10)]);

		await runChecks();

		expect(closedIds()).toEqual([2]);
	});
});
