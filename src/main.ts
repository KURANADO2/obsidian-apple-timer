import { Plugin } from 'obsidian'

export default class AppleTimerPlugin extends Plugin {
	onload(): void {
		this.addRibbonIcon('timer', 'Apple Timer', () => {
			// placeholder — panel activation lands in Task 9
		});
	}
}
