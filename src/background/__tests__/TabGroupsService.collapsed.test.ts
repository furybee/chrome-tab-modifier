import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TabGroupsService } from '../TabGroupsService';
import type { Rule, TabModifierSettings } from '../../common/types';

/**
 * Stateful fake of the tab groups API: update() only changes the properties it receives,
 * so a group the user collapsed or expanded by hand keeps that state unless we send `collapsed`.
 */
type FakeGroup = { id: number; windowId: number; title: string; color: string; collapsed: boolean };
let groups: FakeGroup[] = [];
let nextGroupId = 100;

const later = (fn: () => void) => setTimeout(fn, 0);

const mockChrome = {
	tabs: {
		get: vi.fn(async (tabId: number) => ({ id: tabId })),
		group: vi.fn((options: any, callback: any) => {
			later(() => {
				let groupId = options.groupId;
				if (groupId === undefined) {
					groupId = nextGroupId++;
					groups.push({ id: groupId, windowId: 1, title: '', color: 'grey', collapsed: false });
				}
				callback(groupId);
			});
		}),
		ungroup: vi.fn(),
	},
	tabGroups: {
		get: vi.fn(),
		query: vi.fn((info: any, callback: any) => {
			const result = groups.filter((g) => g.title === info.title && g.color === info.color);
			later(() => callback(result.map((g) => ({ ...g }))));
		}),
		update: vi.fn((groupId: number, props: any, callback: any) => {
			later(() => {
				Object.assign(
					groups.find((g) => g.id === groupId)!,
					props
				);
				callback?.();
			});
		}),
	},
	runtime: { lastError: undefined },
};

// @ts-expect-error - partial mock of the chrome global
global.chrome = mockChrome;

vi.mock('../../common/storage', () => ({
	_getStorageAsync: vi.fn(),
}));

const settingsWith = (collapsed: boolean) =>
	({
		rules: [],
		groups: [{ id: 'g', title: 'Work', color: 'blue', collapsed }],
		settings: {},
	}) as unknown as TabModifierSettings;

const rule = { id: 'r', name: 'r', tab: { group_id: 'g' }, is_enabled: true } as unknown as Rule;
const tab = (id: number) => ({ id, windowId: 1, url: `http://localhost:${id}` }) as chrome.tabs.Tab;

describe('TabGroupsService - collapsed is the initial state only (#589)', () => {
	let service: TabGroupsService;

	beforeEach(() => {
		service = new TabGroupsService();
		vi.clearAllMocks();
		groups = [];
		nextGroupId = 100;
	});

	it('applies the collapsed setting when the group is created', async () => {
		await service.applyGroupRuleToTab(rule, tab(1), settingsWith(true));

		expect(groups).toHaveLength(1);
		expect(groups[0].collapsed).toBe(true);
	});

	it('keeps a group the user expanded when another tab of the group loads', async () => {
		const settings = settingsWith(true);
		await service.applyGroupRuleToTab(rule, tab(1), settings);
		groups[0].collapsed = false; // user expands it by hand

		await service.applyGroupRuleToTab(rule, tab(2), settings);

		expect(groups).toHaveLength(1);
		expect(groups[0].collapsed).toBe(false);
	});

	it('keeps a group the user collapsed when another tab of the group loads', async () => {
		const settings = settingsWith(false);
		await service.applyGroupRuleToTab(rule, tab(1), settings);
		groups[0].collapsed = true; // user collapses it by hand

		await service.applyGroupRuleToTab(rule, tab(2), settings);

		expect(groups[0].collapsed).toBe(true);
	});

	it('still sets title and color on an existing group, without touching collapsed', async () => {
		const settings = settingsWith(true);
		await service.applyGroupRuleToTab(rule, tab(1), settings);
		mockChrome.tabGroups.update.mockClear();

		await service.applyGroupRuleToTab(rule, tab(2), settings);

		expect(mockChrome.tabGroups.update).toHaveBeenCalledTimes(1);
		const props = mockChrome.tabGroups.update.mock.calls[0][1];
		expect(props).toEqual({ title: 'Work', color: 'blue' });
		expect(props).not.toHaveProperty('collapsed');
	});
});
