<?php

namespace App\Http\Controllers;

use App\Events\CardCreated;
use App\Events\CardDeleted;
use App\Events\CardUpdated;
use App\Http\Requests\StoreCardRequest;
use App\Http\Requests\UpdateCardRequest;
use App\Models\Card;
use App\Models\Column;
use Illuminate\Http\RedirectResponse;

class CardController extends Controller
{
    public function store(StoreCardRequest $request, Column $column): RedirectResponse
    {
        $card = $column->cards()->create([
            ...$request->validated(),
            'position' => ($column->cards()->max('position') ?? -1) + 1,
        ]);

        broadcast(new CardCreated($column->board, $card))->toOthers();

        return redirect()->route('boards.show', $column->board)
            ->with('status', 'Card added.');
    }

    public function update(UpdateCardRequest $request, Card $card): RedirectResponse
    {
        $card->update($request->validated());

        broadcast(new CardUpdated($card->column->board, $card))->toOthers();

        return redirect()->route('boards.show', $card->column->board)
            ->with('status', 'Card updated.');
    }

    public function destroy(Card $card): RedirectResponse
    {
        $this->authorize('manageCards', $card->column->board);

        $board = $card->column->board;
        $columnId = $card->column_id;
        $cardId = $card->id;
        $card->delete();

        broadcast(new CardDeleted($board, $cardId, $columnId))->toOthers();

        return redirect()->route('boards.show', $board)
            ->with('status', 'Card deleted.');
    }
}
