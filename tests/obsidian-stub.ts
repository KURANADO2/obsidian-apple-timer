/**
 * Minimal runtime stub of the `obsidian` package for vitest (node environment).
 * The real npm package ships types only — Obsidian provides the runtime — so
 * tests alias 'obsidian' to this file (see vitest.config.ts).
 * Extend as later tasks need more surface.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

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
	constructor(app: any, plugin: any) {
		this.app = app
		this.plugin = plugin
	}
	display(): void { /* noop */ }
	hide(): void { /* noop */ }
}

class BaseComponent {
	disabled = false
	setDisabled(): this { return this }
}

export class TextComponent extends BaseComponent {
	inputEl: any = { value: '' }
	setPlaceholder(_p: string): this { return this }
	setValue(_v: string): this { return this }
	onChange(_cb: (value: string) => any): this { return this }
}

export class ToggleComponent extends BaseComponent {
	setValue(_v: boolean): this { return this }
	setTooltip(_t: string): this { return this }
	onChange(_cb: (value: boolean) => any): this { return this }
}

export class SliderComponent extends BaseComponent {
	setLimits(_min: number, _max: number, _step: number): this { return this }
	setValue(_v: number): this { return this }
	setDynamicTooltip(): this { return this }
	onChange(_cb: (value: number) => any): this { return this }
}

export class DropdownComponent extends BaseComponent {
	addOption(_value: string, _display: string): this { return this }
	addOptions(_options: Record<string, string>): this { return this }
	setValue(_v: string): this { return this }
	onChange(_cb: (value: string) => any): this { return this }
}

export class ButtonComponent extends BaseComponent {
	setButtonText(_t: string): this { return this }
	setCta(): this { return this }
	onClick(_cb: (evt: MouseEvent) => any): this { return this }
}

export class Setting {
	settingEl: any = {}
	nameEl: any = {}
	descEl: any = {}
	controlEl: any = {}
	components: any[] = []
	constructor(_containerEl: any) { /* noop */ }
	setName(_name: string): this { return this }
	setDesc(_desc: string): this { return this }
	setClass(_cls: string): this { return this }
	setTooltip(_t: string): this { return this }
	addText(cb: (text: TextComponent) => any): this { cb(new TextComponent()); return this }
	addToggle(cb: (toggle: ToggleComponent) => any): this { cb(new ToggleComponent()); return this }
	addSlider(cb: (slider: SliderComponent) => any): this { cb(new SliderComponent()); return this }
	addDropdown(cb: (dropdown: DropdownComponent) => any): this { cb(new DropdownComponent()); return this }
	addButton(cb: (button: ButtonComponent) => any): this { cb(new ButtonComponent()); return this }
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
	constructor(_message: string, _duration?: number) { /* noop */ }
}
