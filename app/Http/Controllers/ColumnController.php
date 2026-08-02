<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreColumnRequest;
use App\Http\Requests\UpdateColumnRequest;
use App\Models\Board;
use App\Models\Column;
use Illuminate\Http\RedirectResponse;

class ColumnController extends Controller
{
    public function store(StoreColumnRequest $request, Board $board): RedirectResponse
    {
        $board->columns()->create([
            'name' => $request->validated('name'),
            'position' => ($board->columns()->max('position') ?? -1) + 1,
        ]);

        return redirect()->route('boards.show', $board)
            ->with('status', 'Column added.');
    }

    public function update(UpdateColumnRequest $request, Column $column): RedirectResponse
    {
        $column->update(['name' => $request->validated('name')]);

        return redirect()->route('boards.show', $column->board)
            ->with('status', 'Column renamed.');
    }

    public function destroy(Column $column): RedirectResponse
    {
        $this->authorize('manageCards', $column->board);

        $board = $column->board;
        $column->delete();

        return redirect()->route('boards.show', $board)
            ->with('status', 'Column deleted.');
    }
}
