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

export function initBoard() {
    const root = document.querySelector('[data-board]');
    if (!root) return;

    const boardId = root.dataset.boardId;

    if (root.dataset.canEdit === '1') {
        root.querySelectorAll(listSelector).forEach((list) => {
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
        });
    }

    updateEmptyHints();
}

document.addEventListener('DOMContentLoaded', initBoard);
