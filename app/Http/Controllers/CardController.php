<?php

namespace App\Http\Controllers;

use App\Events\CardCreated;
use App\Events\CardDeleted;
use App\Events\CardUpdated;
use App\Http\Requests\StoreCardRequest;
use App\Http\Requests\UpdateCardRequest;
use App\Models\Card;
use App\Models\Column;
use App\Services\ActivityLogger;
use Illuminate\Http\RedirectResponse;

class CardController extends Controller
{
    public function __construct(private ActivityLogger $activity)
    {
    }

    public function store(StoreCardRequest $request, Column $column): RedirectResponse
    {
        $card = $column->cards()->create([
            ...$request->validated(),
            'position' => ($column->cards()->max('position') ?? -1) + 1,
        ]);

        broadcast(new CardCreated($column->board, $card))->toOthers();

        $this->activity->log($column->board, $request->user(), 'card.created', $card, [
            'card' => $card->title,
            'column' => $column->name,
        ]);

        return redirect()->route('boards.show', $column->board)
            ->with('status', 'Card added.');
    }

    public function update(UpdateCardRequest $request, Card $card): RedirectResponse
    {
        $card->update($request->validated());

        broadcast(new CardUpdated($card->column->board, $card))->toOthers();

        $this->activity->log($card->column->board, $request->user(), 'card.updated', $card, [
            'card' => $card->title,
        ]);

        return redirect()->route('boards.show', $card->column->board)
            ->with('status', 'Card updated.');
    }

    public function destroy(Card $card): RedirectResponse
    {
        $this->authorize('manageCards', $card->column->board);

        $board = $card->column->board;
        $columnId = $card->column_id;
        $cardId = $card->id;
        $title = $card->title;
        $card->delete();

        broadcast(new CardDeleted($board, $cardId, $columnId))->toOthers();

        $this->activity->log($board, request()->user(), 'card.deleted', null, [
            'card' => $title,
        ]);

        return redirect()->route('boards.show', $board)
            ->with('status', 'Card deleted.');
    }
}
