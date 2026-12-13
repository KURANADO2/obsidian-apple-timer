import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { editorInfoField } from 'obsidian'
import { collectBadgeTasks, taskBadgeText, taskBadgeTooltip } from '../records/badges'
import type { BadgeModel, TaskAppleStyle } from '../records/badges'
import { isAppleChildLine } from '../records/format'
import type { Settings } from '../settings'

/** registry pushes a fresh aggregation into every live editor (design §6.2) */
export const badgeRefreshEffect = StateEffect.define<BadgeModel | null>()

export const badgeModelField = StateField.define<BadgeModel | null>({
	create: () => null,
	update: (value, tr) => {
		for (const e of tr.effects) {
			if (e.is(badgeRefreshEffect)) return e.value
		}
		return value
	},
})

/** the registry side of the ViewPlugin lifecycle (BadgeRegistry implements it) */
export interface BadgeViewRegistry {
	add(view: EditorView): void
	remove(view: EditorView): void
}

class BadgeWidget extends WidgetType {
	constructor(private text: string, private tooltip: string, private repeat: boolean) { super() }

	toDOM(): HTMLElement {
		const span = createSpan({ cls: this.repeat ? 'at-badge-task at-badge-repeat' : 'at-badge-task', text: this.text })
		span.setAttribute('title', this.tooltip)
		return span
	}

	ignoreEvent(): boolean { return true }

	eq(other: BadgeWidget): boolean {
		return other.text === this.text && other.tooltip === this.tooltip && other.repeat === this.repeat
	}
}

/**
 * End-of-line apple counts on anchored task lines, live preview only
 * (design §6.2). Decorations are rebuilt from the shared model for the
 * visible ranges only — a 1200-line note costs sub-millisecond per update
 * (spike 2026-12-13). Reading view is served by badgeReading.ts instead.
 */
export function badgeEditorExtension(views: BadgeViewRegistry, getSettings: () => Settings): Extension {
	return [
		badgeModelField,
		ViewPlugin.fromClass(class {
			decorations: DecorationSet
			private view: EditorView

			constructor(view: EditorView) {
				this.view = view
				views.add(view)
				this.decorations = this.build(view)
			}

			update(u: ViewUpdate): void {
				const modelChanged = u.startState.field(badgeModelField) !== u.state.field(badgeModelField)
				if (u.docChanged || u.viewportChanged || modelChanged) {
					this.decorations = this.build(u.view)
				}
			}

			destroy(): void {
				views.remove(this.view)
			}

			build(view: EditorView): DecorationSet {
				const builder = new RangeSetBuilder<Decoration>()
				const settings = getSettings()
				if (!settings.showAttentionBadges || !settings.showTaskApples) return builder.finish()
				const model = view.state.field(badgeModelField)
				const path = view.state.field(editorInfoField).file?.path
				if (model === null || path === undefined) return builder.finish()
				const style: TaskAppleStyle = settings.taskAppleStyle
				const visible = new Set<number>()
				for (const { from, to } of view.visibleRanges) {
					const first = view.state.doc.lineAt(from).number
					const last = view.state.doc.lineAt(to).number
					for (let n = first; n <= last; n++) visible.add(n)
				}
				const hits = collectBadgeTasks(view.state.doc.toJSON(), model, path)
					.filter((h) => visible.has(h.lineNo + 1))
				const decos: Array<{ from: number; deco: Decoration }> = []
				for (const h of hits) {
					const pos = view.state.doc.line(h.lineNo + 1).to
					decos.push({ from: pos, deco: Decoration.widget({
						widget: new BadgeWidget(taskBadgeText(h.badge, style), taskBadgeTooltip(h.badge), style === 'repeat'),
						side: 1,
					}) })
				}
				// child-line class decorations interleave with widgets by position
				for (const { from, to } of view.visibleRanges) {
					for (let pos = from; pos <= to;) {
						const line = view.state.doc.lineAt(pos)
						if (isAppleChildLine(line.text)) {
							decos.push({ from: line.from, deco: Decoration.line({ class: 'at-child-line' }) })
						}
						pos = line.to + 1
					}
				}
				decos.sort((a, b) => a.from - b.from)
				for (const d of decos) builder.add(d.from, d.from, d.deco)
				return builder.finish()
			}
		}, { decorations: (v) => v.decorations }),
	]
}