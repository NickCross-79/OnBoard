import Sortable from 'sortablejs';

/**
 * Kanban board client: drag-and-drop with optimistic updates.
 *
 * The DOM is the optimistic state — SortableJS moves the card element
 * immediately, then we PATCH the move to the server. On failure we
 * reconcile against GET /boards/{id}/state.
 */

const listSelector = '[data-cards]';

function cardEl(cardId) {
    return document.querySelector(`[data-card][data-card-id="${cardId}"]`);
}

function listEl(columnId) {
    return document.querySelector(`${listSelector}[data-column-id="${columnId}"]`);
}

export function updateEmptyHints() {
    document.querySelectorAll(listSelector).forEach((list) => {
        const hasCards = list.querySelector('[data-card]') !== null;
        const hint = list.querySelector('[data-empty-hint]');

        if (hasCards && hint) {
            hint.remove();
        } else if (!hasCards && !hint) {
            const li = document.createElement('li');
            li.dataset.emptyHint = '';
            li.className = 'rounded-md border-2 border-dashed border-gray-300 px-3 py-4 text-center text-xs text-gray-400';
            li.textContent = 'Drop cards here';
            list.appendChild(li);
        }
    });
}

/**
 * Reorder existing card elements to match [{id, card_ids}] from the server.
 */
export function applyColumnOrders(columns) {
    columns.forEach(({ id, card_ids: cardIds }) => {
        const list = listEl(id);
        if (!list) return;

        cardIds.forEach((cardId) => {
            const el = cardEl(cardId);
            if (el) list.appendChild(el);
        });
    });

    updateEmptyHints();
}

export async function reconcileFromServer(boardId) {
    try {
        const { data } = await window.axios.get(`/boards/${boardId}/state`);
        applyColumnOrders(data.columns);
    } catch {
        window.location.reload();
    }
}

async function persistMove(boardId, evt) {
    const cardId = evt.item.dataset.cardId;
    const columnId = evt.to.dataset.columnId;

    try {
        const { data } = await window.axios.patch(`/cards/${cardId}/move`, {
            column_id: Number(columnId),
            position: evt.newIndex,
        });

        // Reconcile with the authoritative order (harmless if identical).
        applyColumnOrders(data.columns);
    } catch {
        await reconcileFromServer(boardId);
    }
}

function initSortableOn(list, boardId) {
    new Sortable(list, {
        group: 'cards',
        draggable: '[data-card]',
        filter: 'input, textarea, select, button, summary, form, [data-no-drag]',
        preventOnFilter: false,
        animation: 150,
        ghostClass: 'opacity-50',
        onEnd: (evt) => {
            updateEmptyHints();

            if (evt.from === evt.to && evt.oldIndex === evt.newIndex) {
                return;
            }

            persistMove(boardId, evt);
        },
    });
}

function htmlToElement(html) {
    const template = document.createElement('template');
    template.innerHTML = html.trim();
    return template.content.firstElementChild;
}

function pickHtml(event, canEdit) {
    return canEdit ? event.html.editable : event.html.readonly;
}

function initEcho(boardId, canEdit) {
    window.Echo.private(`board.${boardId}`)
        .listen('CardMoved', (e) => {
            applyColumnOrders(e.columns);
        })
        .listen('CardCreated', (e) => {
            const list = listEl(e.card.column_id);
            if (!list || cardEl(e.card.id)) return;
            list.appendChild(htmlToElement(pickHtml(e, canEdit)));
            updateEmptyHints();
        })
        .listen('CardUpdated', (e) => {
            const el = cardEl(e.card.id);
            if (el) el.replaceWith(htmlToElement(pickHtml(e, canEdit)));
        })
        .listen('CardDeleted', (e) => {
            cardEl(e.card.id)?.remove();
            updateEmptyHints();
        })
        .listen('ColumnCreated', (e) => {
            if (document.querySelector(`[data-column][data-column-id="${e.column.id}"]`)) return;
            const columnEl = htmlToElement(pickHtml(e, canEdit));
            const container = document.querySelector('[data-columns]');
            const addColumn = container.querySelector('[data-add-column]');
            addColumn ? container.insertBefore(columnEl, addColumn) : container.appendChild(columnEl);
            if (canEdit) {
                initSortableOn(columnEl.querySelector(listSelector), boardId);
            }
            updateEmptyHints();
        })
        .listen('ColumnUpdated', (e) => {
            const name = document.querySelector(`[data-column][data-column-id="${e.column.id}"] [data-column-name]`);
            if (name) name.textContent = e.column.name;
        })
        .listen('ColumnDeleted', (e) => {
            document.querySelector(`[data-column][data-column-id="${e.column.id}"]`)?.remove();
        })
        .listen('ActivityLogged', (e) => {
            const feed = document.querySelector('[data-activity-feed]');
            if (!feed || feed.querySelector(`[data-activity-id="${e.activity.id}"]`)) return;

            feed.querySelector('[data-activity-empty]')?.remove();
            feed.insertAdjacentHTML('afterbegin', e.html);

            // Keep the live feed bounded to roughly what the server renders.
            while (feed.children.length > 30) {
                feed.lastElementChild.remove();
            }
        });
}

function renderPresence(container, members) {
    container.innerHTML = '';

    const list = [...members.values()];
    const shown = list.slice(0, 5);

    shown.forEach((member) => {
        const el = document.createElement('span');
        el.className = 'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ring-2 ring-white';
        el.style.backgroundColor = member.color;
        el.title = `${member.name} is viewing`;
        el.dataset.presenceUser = member.id;
        el.textContent = member.initials;

        const dot = document.createElement('span');
        dot.className = 'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-green-500 ring-2 ring-white';
        el.appendChild(dot);

        container.appendChild(el);
    });

    if (list.length > shown.length) {
        const more = document.createElement('span');
        more.className = 'inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-600 ring-2 ring-white';
        more.textContent = `+${list.length - shown.length}`;
        container.appendChild(more);
    }
}

function initPresence(boardId) {
    const container = document.querySelector('[data-presence-avatars]');
    if (!container) return;

    const members = new Map();
    const render = () => renderPresence(container, members);

    window.Echo.join(`board.${boardId}.presence`)
        .here((users) => {
            members.clear();
            users.forEach((user) => members.set(user.id, user));
            render();
        })
        .joining((user) => {
            members.set(user.id, user);
            render();
        })
        .leaving((user) => {
            members.delete(user.id);
            render();
        });
}

export function initBoard() {
    const root = document.querySelector('[data-board]');
    if (!root) return;

    const boardId = root.dataset.boardId;
    const canEdit = root.dataset.canEdit === '1';

    if (canEdit) {
        root.querySelectorAll(listSelector).forEach((list) => initSortableOn(list, boardId));
    }

    updateEmptyHints();
    initEcho(boardId, canEdit);
    initPresence(boardId);
}

document.addEventListener('DOMContentLoaded', initBoard);
