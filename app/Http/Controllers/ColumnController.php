<?php

namespace App\Http\Controllers;

use App\Events\ColumnCreated;
use App\Events\ColumnDeleted;
use App\Events\ColumnUpdated;
use App\Http\Requests\StoreColumnRequest;
use App\Http\Requests\UpdateColumnRequest;
use App\Models\Board;
use App\Models\Column;
use App\Services\ActivityLogger;
use Illuminate\Http\RedirectResponse;

class ColumnController extends Controller
{
    public function __construct(private ActivityLogger $activity)
    {
    }

    public function store(StoreColumnRequest $request, Board $board): RedirectResponse
    {
        $column = $board->columns()->create([
            'name' => $request->validated('name'),
            'position' => ($board->columns()->max('position') ?? -1) + 1,
        ]);

        broadcast(new ColumnCreated($board, $column))->toOthers();

        $this->activity->log($board, $request->user(), 'column.created', null, [
            'column' => $column->name,
        ]);

        return redirect()->route('boards.show', $board)
            ->with('status', 'Column added.');
    }

    public function update(UpdateColumnRequest $request, Column $column): RedirectResponse
    {
        $column->update(['name' => $request->validated('name')]);

        broadcast(new ColumnUpdated($column->board, $column))->toOthers();

        $this->activity->log($column->board, $request->user(), 'column.updated', null, [
            'column' => $column->name,
        ]);

        return redirect()->route('boards.show', $column->board)
            ->with('status', 'Column renamed.');
    }

    public function destroy(Column $column): RedirectResponse
    {
        $this->authorize('manageCards', $column->board);

        $board = $column->board;
        $columnId = $column->id;
        $name = $column->name;
        $column->delete();

        broadcast(new ColumnDeleted($board, $columnId))->toOthers();

        $this->activity->log($board, request()->user(), 'column.deleted', null, [
            'column' => $name,
        ]);

        return redirect()->route('boards.show', $board)
            ->with('status', 'Column deleted.');
    }
}
