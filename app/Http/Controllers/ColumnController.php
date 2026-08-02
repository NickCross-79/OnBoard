<?php

namespace App\Http\Controllers;

use App\Events\ColumnCreated;
use App\Events\ColumnDeleted;
use App\Events\ColumnUpdated;
use App\Http\Requests\StoreColumnRequest;
use App\Http\Requests\UpdateColumnRequest;
use App\Models\Board;
use App\Models\Column;
use Illuminate\Http\RedirectResponse;

class ColumnController extends Controller
{
    public function store(StoreColumnRequest $request, Board $board): RedirectResponse
    {
        $column = $board->columns()->create([
            'name' => $request->validated('name'),
            'position' => ($board->columns()->max('position') ?? -1) + 1,
        ]);

        broadcast(new ColumnCreated($board, $column))->toOthers();

        return redirect()->route('boards.show', $board)
            ->with('status', 'Column added.');
    }

    public function update(UpdateColumnRequest $request, Column $column): RedirectResponse
    {
        $column->update(['name' => $request->validated('name')]);

        broadcast(new ColumnUpdated($column->board, $column))->toOthers();

        return redirect()->route('boards.show', $column->board)
            ->with('status', 'Column renamed.');
    }

    public function destroy(Column $column): RedirectResponse
    {
        $this->authorize('manageCards', $column->board);

        $board = $column->board;
        $columnId = $column->id;
        $column->delete();

        broadcast(new ColumnDeleted($board, $columnId))->toOthers();

        return redirect()->route('boards.show', $board)
            ->with('status', 'Column deleted.');
    }
}
