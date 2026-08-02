<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreCardRequest;
use App\Http\Requests\UpdateCardRequest;
use App\Models\Card;
use App\Models\Column;
use Illuminate\Http\RedirectResponse;

class CardController extends Controller
{
    public function store(StoreCardRequest $request, Column $column): RedirectResponse
    {
        $column->cards()->create([
            ...$request->validated(),
            'position' => ($column->cards()->max('position') ?? -1) + 1,
        ]);

        return redirect()->route('boards.show', $column->board)
            ->with('status', 'Card added.');
    }

    public function update(UpdateCardRequest $request, Card $card): RedirectResponse
    {
        $card->update($request->validated());

        return redirect()->route('boards.show', $card->column->board)
            ->with('status', 'Card updated.');
    }

    public function destroy(Card $card): RedirectResponse
    {
        $this->authorize('manageCards', $card->column->board);

        $board = $card->column->board;
        $card->delete();

        return redirect()->route('boards.show', $board)
            ->with('status', 'Card deleted.');
    }
}
