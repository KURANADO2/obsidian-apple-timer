/**
 * Minimal runtime stub of the `obsidian` package for vitest (node environment).
 * The real npm package ships types only — Obsidian provides the runtime — so
 * tests alias 'obsidian' to this file (see vitest.config.ts).
 * Extend as later tasks need more surface.
 */

export class App {
	vault = new Vault()
	workspace: any = {}
}

export class Plugin {
	app: App = new App()
	manifest: any = {}
	async loadData(): Promise<any> { return null }
	async saveData(_data: any): Promise<void> { /* noop */ }
	addRibbonIcon(_icon: string, _title: string, _cb: (evt: MouseEvent) => any): any { return {} }
	addSettingTab(_tab: any): void { /* noop */ }
	addCommand(_cmd: any): any { return {} }
	addStatusBarItem(): any { return {} }
	registerEvent(_ref: any): void { /* noop */ }
	registerInterval(_id: number): number { return _id }
	registerView(_type: string, _factory: (leaf: any) => any): void { /* noop */ }
}

export class PluginSettingTab {
	app: any
	plugin: any
	containerEl: any = {
		empty: () => undefined,
		createEl: () => ({ createEl: () => ({}), setText: () => ({}) }),
	}
	/** declarative surface (design 2026-12-19): subclasses override these */
	settingItems: any[] = []
	updateCalls = 0
	refreshCalls = 0
	constructor(app: any, plugin: any) {
		this.app = app
		this.plugin = plugin
	}
	getSettingDefinitions(): any[] { return [] }
	getControlValue(_key: string): unknown { return undefined }
	setControlValue(_key: string, _value: unknown): void { /* noop */ }
	update(): void { this.updateCalls++ }
	refreshDomState(): void { this.refreshCalls++ }
	display(): void { /* noop */ }
	hide(): void { /* noop */ }
}

class BaseComponent {
	disabled = false
	setDisabled(v = true): this { this.disabled = v; return this }
}

export class TextComponent extends BaseComponent {
	inputEl: any = { value: '' }
	setPlaceholder(_p: string): this { return this }
	setValue(_v: string): this { return this }
	onChange(_cb: (value: string) => any): this { return this }
}

export class ToggleComponent extends BaseComponent {
	toggleEl: any = makeStubEl('div')
	changeCb: ((value: boolean) => any) | null = null
	setValue(_v: boolean): this { return this }
	setTooltip(_t: string): this { return this }
	onChange(_cb: (value: boolean) => any): this { this.changeCb = _cb; return this }
}

export class SliderComponent extends BaseComponent {
	setLimits(_min: number, _max: number, _step: number): this { return this }
	setValue(_v: number): this { return this }
	setDynamicTooltip(): this { return this }
	onChange(_cb: (value: number) => any): this { return this }
}

export class DropdownComponent extends BaseComponent {
	options: Record<string, string> = {}
	addOption(_value: string, _display: string): this { this.options[_value] = _display; return this }
	addOptions(_options: Record<string, string>): this { Object.assign(this.options, _options); return this }
	setValue(_v: string): this { return this }
	onChange(_cb: (value: string) => any): this { return this }
}

export class ButtonComponent extends BaseComponent {
	destructive = false
	buttonText = ''
	icon = ''
	tooltip = ''
	clickCb: ((evt?: MouseEvent) => any) | null = null
	setButtonText(_t: string): this { this.buttonText = _t; return this }
	setIcon(_i: string): this { this.icon = _i; return this }
	setTooltip(_t: string): this { this.tooltip = _t; return this }
	setCta(): this { return this }
	setDestructive(): this { this.destructive = true; return this }
	onClick(_cb: (evt?: MouseEvent) => any): this { this.clickCb = _cb; return this }
}

/** tests run against the latest API surface — version guards take the new branch */
export function requireApiVersion(_version: string): boolean { return true }

export class Setting {
	settingEl: any = {}
	nameEl: any = {}
	descEl: any = {}
	controlEl: any = makeStubEl()
	components: any[] = []
	name = ''
	desc = ''
	constructor(_containerEl: any) { /* noop */ }
	setName(_name: string): this { this.name = _name; return this }
	setDesc(_desc: string): this { this.desc = _desc; return this }
	setClass(_cls: string): this { return this }
	setTooltip(_t: string): this { return this }
	addText(cb: (text: TextComponent) => any): this { const c = new TextComponent(); this.components.push(c); cb(c); return this }
	addToggle(cb: (toggle: ToggleComponent) => any): this { const c = new ToggleComponent(); this.components.push(c); cb(c); return this }
	addSlider(cb: (slider: SliderComponent) => any): this { const c = new SliderComponent(); this.components.push(c); cb(c); return this }
	addDropdown(cb: (dropdown: DropdownComponent) => any): this { const c = new DropdownComponent(); this.components.push(c); cb(c); return this }
	addButton(cb: (button: ButtonComponent) => any): this { const c = new ButtonComponent(); this.components.push(c); cb(c); return this }
}

export class TAbstractFile {
	path = ''
	name = ''
}

export class TFile extends TAbstractFile {
	extension = ''
	basename = ''
	stat: any = null
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = []
}

export class Vault {
	getFiles(): TFile[] { return [] }
	getAbstractFileByPath(_path: string): TAbstractFile | null { return null }
	adapter: any = {}
}

export class Notice {
	static messages: string[] = []
	constructor(_message: string, _duration?: number) {
		Notice.messages.push(_message)
	}
}

/** presence glue reads Platform for the device tag; tests default to desktop */
export const Platform = {
	isDesktop: true,
	isMobile: false,
	isIosApp: false,
	isAndroidApp: false,
	isMacOS: false,
	isWin: true,
	isLinux: false,
}

/** presence HTTP adapter wraps this; tests that need behavior inject their own fake */
export async function requestUrl(_req: any): Promise<any> {
	return { status: 200, text: '', json: {} }
}

/**
 * Identity-tracking fake element: createEl/createDiv/createSpan append real
 * child objects, empty() detaches them, addEventListener records handlers.
 * Lets view tests assert DOM node identity across re-renders (the click-swallow
 * regression: a rebuilt button never receives the click whose mousedown landed
 * on the old node) and dispatch stored click handlers.
 */
export function makeStubEl(tag = 'div', opts: { cls?: string; text?: string } = {}): any {
	const el: any = {
		tag,
		cls: opts.cls ?? '',
		text: opts.text ?? '',
		style: {},
		children: [],
		listeners: {} as Record<string, Array<(e?: any) => void>>,
		setText: (t: string) => { el.text = t; return el },
		setAttribute: () => el,
		addClass: () => el,
		removeClass: () => el,
		toggleClass: () => el,
		empty: () => { el.children.length = 0; return el },
		addEventListener: (type: string, fn: (e?: any) => void) => {
			;(el.listeners[type] ??= []).push(fn)
		},
		createEl: (t: string, o?: { cls?: string; text?: string }) => {
			const child = makeStubEl(t, o)
			el.children.push(child)
			return child
		},
		createDiv: (o?: { cls?: string; text?: string }) => el.createEl('div', o),
		createSpan: (o?: { cls?: string; text?: string }) => el.createEl('span', o),
		appendChild: (child: any) => { el.children.push(child); return child },
	}
	return el
}

export class Component {
	registerInterval(id: number): number { return id }
	registerEvent(_ref: any): void { /* noop */ }
	addChild<T>(child: T): T { return child }
	removeChild<T>(child: T): T { return child }
	detach(): void { /* noop */ }
}

/** src/ui/statsBlock.ts extends this at module load — tests that import
 *  src/main.ts pull the whole chain in, so the stub must provide it. */
export class MarkdownRenderChild extends Component {
	containerEl: any
	constructor(containerEl?: any) {
		super()
		this.containerEl = containerEl
	}
	onload(): void { /* noop */ }
	onunload(): void { /* noop */ }
}

export class ItemView extends Component {
	leaf: any
	app: any = new App()
	contentEl: any = makeStubEl()
	constructor(leaf?: any) {
		super()
		this.leaf = leaf
	}
	getViewType(): string { return '' }
	getDisplayText(): string { return '' }
	getIcon(): string { return '' }
	requestRender(): void { /* noop */ }
	onOpen(): void { /* noop */ }
	onClose(): void { /* noop */ }
}

export class WorkspaceLeaf {}

export class MarkdownView extends ItemView {
	editor: any = {}
	file: any = null
}

export class Modal {
	app: any
	titleEl: any = makeStubEl()
	contentEl: any = makeStubEl()
	modalEl: any = makeStubEl()
	constructor(app?: any) {
		this.app = app
	}
	open(): void { /* noop */ }
	close(): void { /* noop */ }
	onOpen(): void { /* noop */ }
	onClose(): void { /* noop */ }
}

export class SuggestModal extends Modal {
	setPlaceholder(_placeholder: string): void { /* noop */ }
}

export class FuzzySuggestModal<T> extends SuggestModal {
	getItems(): T[] { return [] }
	getItemText(_item: T): string { return '' }
	onChooseItem(_item: T, _evt: MouseEvent | KeyboardEvent): void { /* noop */ }
}
