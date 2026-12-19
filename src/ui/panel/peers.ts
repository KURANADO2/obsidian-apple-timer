import type { ConnectionState } from '../../presence/protocol'
import type { PersonView, PresencePanelState } from '../../presence/peerStore'
import { syncFeatureEnabled } from '../../presence/invite'
import type { InviteRowModel } from '../../presence/invite'
import type { Settings } from '../../settings'
import type { PeerCardModel } from '../viewHelpers'
import { peerCardModel, peerStructureChanged } from '../viewHelpers'
import type { PanelComponent, PanelCtx, PanelState } from './types'

/** connection dot tooltips (design §9.5.4) — moved here with the peers DOM */
const CONN_TOOLTIP: Record<ConnectionState, string> = {
	ok: 'Relay reachable',
	retrying: 'Retrying…',
	failed: 'Relay unreachable — check settings',
}

/** the nodes of one mounted peer card that the per-second diff may write.
 * title/task/name are NOT here: they are part of the structure gate, so a
 * change rebuilds the card instead of being patched in place. */
interface PeerCardRefs {
	/** identity key for in-place reordering (model order can change without
	 * any structure change — stale/running drive mergeByPerson's comparator) */
	personId: string
	card: HTMLElement
	dot: HTMLElement
	nameEl: HTMLElement
	/** ' · N devices' span inside the name; null while only one active device */
	devicesEl: HTMLElement | null
	phaseEl: HTMLElement
	/** MM:SS span; null exactly while the person is idle (phase is gated, so
	 * this never flips within a diff window — idle cards have no clock) */
	clockEl: HTMLElement | null
	todayEl: HTMLElement
	/** 'last seen Xm ago' div; null while the person is fresh */
	lastSeenEl: HTMLElement | null
	/** last APPLIED display model — the diff writes only changed fields */
	model: PeerCardModel
	/** last applied stale flag (the gray-out class is not in PeerCardModel) */
	stale: boolean
}

/**
 * Peers section component (design §9.5, ruling §8 R1) — one card per person,
 * owned end to end: the .at-peers container, the head (title + connection dot),
 * the empty hint and every card.
 *
 * R1 cadence split:
 * - MODEL recompute is a TIME cadence: every dispatch (onSecond AND
 *   onStructure) reads state.presence, which the view assembles through
 *   getPresence() → mergeByPerson(slots, Date.now()) → interpolateRemaining's
 *   two-segment age formula. The component NEVER decrements a cached countdown
 *   locally — that was the 2026-12-13 upward-jump bug. Recomputing per second
 *   keeps stale gray-out (threshold max(15s, 5×poll)), lastSeen minutes, dot
 *   color and card order alive during the relay backoff (up to 30s with no
 *   room arrival, client.ts BACKOFF_CAP_MS) instead of freezing them.
 * - DOM is DIFFED: peerStructureChanged (personId/name/phase/title/task
 *   projection) decides rebuild vs patch, applied in canonical personId order
 *   so a pure stale/running-driven reorder does NOT rebuild: the in-place path
 *   MOVES the existing card nodes into the fresh model order (insertBefore
 *   moves preserve node state) and then patches the time-derived parts
 *   (countdown text, stale class, lastSeen, dot color, phase '(paused)' suffix,
 *   today text, device hint). Membership/name/phase/title/task changes still
 *   take the rebuild path.
 *
 * presence null (master switch or watchPeers off) → the whole section is
 * emptied and hidden, zero UI trace. mount is re-entrant after dispose
 * (§8 R3③); dispose removes the container and drops every reference.
 * Thin DOM glue: all display math stays in peerCardModel / peerStructureChanged
 * / mergeByPerson (pure, unit-tested); zero obsidian imports.
 */
export function createPeersComponent(): PanelComponent {
	let peersEl: HTMLElement | null = null
	let connEl: HTMLElement | null = null
	/** last applied connection state — the head dot is patched, never rebuilt */
	let connState: ConnectionState | null = null
	let cards: PeerCardRefs[] = []
	/** persons of the last applied model (build or in-place patch), kept in
	 * display order; null = nothing mounted (first frame / hidden) */
	let builtPersons: PersonView[] | null = null
	let hidden = true

	const setConnTooltip = (connection: ConnectionState): void => {
		connEl?.setAttribute('aria-label', CONN_TOOLTIP[connection])
		connEl?.setAttribute('title', CONN_TOOLTIP[connection])
	}

	const applyConnection = (connection: ConnectionState): void => {
		if (connEl === null || connState === connection) return
		if (connState !== null) connEl.removeClass(`at-conn-${connState}`)
		connEl.addClass(`at-conn-${connection}`)
		setConnTooltip(connection)
		connState = connection
	}

	/** full card build — same DOM structure and class names as the former
	 * renderPeers, so styles/animations are untouched */
	const buildCard = (person: PersonView): PeerCardRefs => {
		const model = peerCardModel(person)
		const card = peersEl!.createDiv({ cls: 'at-peer-card' })
		if (person.stale) card.addClass('at-peer-stale')
		const dot = card.createSpan({ cls: `at-peer-dot ${model.dotClass}` })
		const nameEl = card.createSpan({ cls: 'at-peer-name', text: person.name })
		let devicesEl: HTMLElement | null = null
		if (model.deviceHint !== null) {
			devicesEl = nameEl.createSpan({ cls: 'at-peer-devices', text: ` · ${model.deviceHint}` })
		}
		const phaseEl = card.createSpan({ cls: 'at-peer-phase', text: model.phaseLabel })
		let clockEl: HTMLElement | null = null
		if (model.clockText !== '') {
			clockEl = card.createSpan({ cls: 'at-peer-clock', text: model.clockText })
		}
		const todayEl = card.createDiv({ cls: 'at-peer-today', text: model.todayText })
		if (model.title !== null) card.createDiv({ cls: 'at-peer-title', text: model.title })
		if (model.task !== null) card.createDiv({ cls: 'at-peer-task', text: model.task })
		let lastSeenEl: HTMLElement | null = null
		if (model.lastSeenText !== null) {
			lastSeenEl = card.createDiv({ cls: 'at-peer-lastseen', text: model.lastSeenText })
		}
		return { personId: person.personId, card, dot, nameEl, devicesEl, phaseEl, clockEl, todayEl, lastSeenEl, model, stale: person.stale }
	}

	// sync-focus entry button (design 2026-12-18 §6.3): lives in the head,
	// gated by the three presence switches; settings flips patch it in place
	let ctx: PanelCtx | null = null
	let inviteBtn: HTMLButtonElement | null = null
	let lastSettings: Settings | null = null

	const applyInviteGate = (syncInvite: InviteRowModel | null): void => {
		if (inviteBtn === null) return
		const featureOn = lastSettings !== null && syncFeatureEnabled(lastSettings)
		// symmetric refusal: a local joined countdown or a running synced session
		// (host or joiner) blocks hosting; another device's join does not
		const committed = syncInvite !== null
			&& (syncInvite.kind === 'synced' || (syncInvite.kind === 'joined' && !syncInvite.joinedOnOtherDevice))
		const on = featureOn && !committed
		inviteBtn.disabled = !on
		inviteBtn.setAttribute('title', on
			? 'Invite the room to start a focus session together'
			: committed
				? 'Finish or leave the current focus-together session to invite'
				: 'Enable presence, broadcasting and watching to use this')
	}

	const rebuild = (presence: PresencePanelState): void => {
		peersEl!.empty()
		cards = []
		const head = peersEl!.createDiv({ cls: 'at-peers-head' })
		head.createSpan({ cls: 'at-peers-title', text: 'Peers' })
		inviteBtn = head.createEl('button', { cls: 'at-btn at-peers-invite', text: '🍎 Focus together' })
		inviteBtn.addEventListener('click', () => ctx?.openInviteModal?.())
		connEl = head.createSpan({ cls: `at-conn-dot at-conn-${presence.connection}` })
		connState = presence.connection
		setConnTooltip(presence.connection)
		if (presence.persons.length === 0) {
			peersEl!.createDiv({
				cls: 'at-peers-empty',
				text: 'No peers yet — share your pairing string from Settings',
			})
			builtPersons = []
			return
		}
		for (const person of presence.persons) cards.push(buildCard(person))
		builtPersons = presence.persons
	}

	/** time-derived patch on an existing card — writes only changed fields, so
	 * the twice-per-second dispatch overlap (tickSecond + structure sync) and
	 * same-model polls cost zero DOM writes */
	const applyCard = (refs: PeerCardRefs, person: PersonView): void => {
		const model = peerCardModel(person)
		const prev = refs.model
		if (person.stale !== refs.stale) {
			refs.card.toggleClass('at-peer-stale', person.stale)
			refs.stale = person.stale
		}
		if (model.dotClass !== prev.dotClass) {
			refs.dot.removeClass(prev.dotClass)
			refs.dot.addClass(model.dotClass)
		}
		// running can flip without a structure change → the '(paused)' suffix
		if (model.phaseLabel !== prev.phaseLabel) refs.phaseEl.setText(model.phaseLabel)
		// phase is gated, so clockEl is non-null exactly when clockText is non-empty
		if (model.clockText !== prev.clockText) refs.clockEl?.setText(model.clockText)
		if (model.todayText !== prev.todayText) refs.todayEl.setText(model.todayText)
		if (model.deviceHint !== prev.deviceHint) {
			if (model.deviceHint === null) {
				refs.devicesEl?.remove()
				refs.devicesEl = null
			} else if (refs.devicesEl === null) {
				refs.devicesEl = refs.nameEl.createSpan({ cls: 'at-peer-devices', text: ` · ${model.deviceHint}` })
			} else {
				refs.devicesEl.setText(` · ${model.deviceHint}`)
			}
		}
		if (model.lastSeenText !== prev.lastSeenText) {
			if (model.lastSeenText === null) {
				refs.lastSeenEl?.remove()
				refs.lastSeenEl = null
			} else if (refs.lastSeenEl === null) {
				// stale just flipped: the div is appended last, its build position
				refs.lastSeenEl = refs.card.createDiv({ cls: 'at-peer-lastseen', text: model.lastSeenText })
			} else {
				refs.lastSeenEl.setText(model.lastSeenText)
			}
		}
		refs.model = model
	}

	/** canonical order for the structure gate: comparing both projections
	 * sorted by personId makes the gate order-insensitive AT THE CALL SITE
	 * (the tested helper itself is unchanged). Rank lives in mergeByPerson's
	 * comparator — stale and running are time-derived, NOT part of the
	 * structure projection — so a pure reorder must reach the in-place path
	 * (§8 R1: 排序每秒在已有节点上更新). Membership changes still fire the
	 * gate: length mismatch or a personId the baseline does not have. */
	const byPersonId = (a: PersonView, b: PersonView): number =>
		a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0

	/** move the existing card nodes into the fresh model order — insertBefore
	 * MOVES a node (its state survives), never rebuilds it. A card already in
	 * its target position is not touched: unchanged order = zero DOM writes. */
	const reorderCards = (persons: PersonView[]): void => {
		if (cards.length === 0) return
		const byId = new Map(cards.map((r): [string, PeerCardRefs] => [r.personId, r]))
		const ordered: PeerCardRefs[] = []
		// cards always sit after the head; walk the target order placing each
		// card right after the previous one (the head anchors the first)
		let anchor: Element | null = peersEl!.firstElementChild
		for (const person of persons) {
			// the gate passed → same membership, every personId has a card
			const refs = byId.get(person.personId)!
			ordered.push(refs)
			const sibling: Element | null = anchor?.nextElementSibling ?? null
			if (sibling !== refs.card) peersEl!.insertBefore(refs.card, sibling)
			anchor = refs.card
		}
		cards = ordered
	}

	const update = (presence: PresencePanelState | null, settings: Settings | null, syncInvite: InviteRowModel | null): void => {
		lastSettings = settings
		if (peersEl === null) return
		if (presence === null) {
			// master switch / watch off → zero UI trace; drop the build baseline
			// so the section rebuilds fresh when presence returns
			if (!hidden) {
				peersEl.empty()
				peersEl.addClass('at-hidden')
				hidden = true
			}
			connEl = null
			connState = null
			cards = []
			builtPersons = null
			inviteBtn = null
			return
		}
		if (hidden) {
			peersEl.removeClass('at-hidden')
			hidden = false
		}
		if (
			builtPersons === null
			|| peerStructureChanged(
				[...builtPersons].sort(byPersonId),
				[...presence.persons].sort(byPersonId),
			)
		) {
			rebuild(presence)
			applyInviteGate(syncInvite)
			return
		}
		// structure unchanged: move the cards into the fresh model order
		// (stale/running can reorder without any structure change), then patch
		// the time-derived parts on the existing nodes
		reorderCards(presence.persons)
		applyConnection(presence.connection)
		for (let i = 0; i < cards.length; i++) applyCard(cards[i], presence.persons[i])
		builtPersons = presence.persons
		applyInviteGate(syncInvite)
	}

	return {
		mount(host: HTMLElement, c: PanelCtx): void {
			// self-guard: a double mount without dispose must not leak the old section
			peersEl?.remove()
			peersEl = host.createDiv({ cls: 'at-peers' })
			peersEl.addClass('at-hidden')
			hidden = true
			connEl = null
			connState = null
			cards = []
			builtPersons = null
			ctx = c ?? null
			inviteBtn = null
			lastSettings = null
		},

		dispose(): void {
			peersEl?.remove()
			peersEl = null
			connEl = null
			connState = null
			cards = []
			builtPersons = null
			hidden = true
			ctx = null
			inviteBtn = null
			lastSettings = null
		},

		onSecond(s: PanelState): void {
			update(s.presence, s.settings, s.syncInvite)
		},

		onStructure(s: PanelState): void {
			update(s.presence, s.settings, s.syncInvite)
		},
	}
}
