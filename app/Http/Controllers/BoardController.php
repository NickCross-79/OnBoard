<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreBoardRequest;
use App\Http\Requests\UpdateBoardRequest;
use App\Models\Board;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;

class BoardController extends Controller
{
    public function index(Request $request): View
    {
        $this->authorize('viewAny', Board::class);

        $boards = $request->user()->boards()
            ->with('owner', 'members')
            ->withCount(['columns', 'cards'])
            ->orderBy('name')
            ->get();

        return view('boards.index', ['boards' => $boards]);
    }

    public function create(): View
    {
        $this->authorize('create', Board::class);

        return view('boards.create');
    }

    public function store(StoreBoardRequest $request): RedirectResponse
    {
        $board = $request->user()->ownedBoards()->create($request->validated());

        $board->members()->attach($request->user(), ['role' => Board::ROLE_OWNER]);

        return redirect()->route('boards.show', $board)
            ->with('status', 'Board created.');
    }

    public function show(Request $request, Board $board): View
    {
        $this->authorize('view', $board);

        $board->load([
            'columns.cards.assignee',
            'members',
            'activities' => fn ($query) => $query->with('user')->limit(30),
        ]);

        return view('boards.show', [
            'board' => $board,
            'role' => $board->memberRole($request->user()),
            'canEdit' => $request->user()->can('manageCards', $board),
        ]);
    }

    public function edit(Board $board): View
    {
        $this->authorize('update', $board);

        $board->load('members');

        return view('boards.edit', ['board' => $board]);
    }

    public function update(UpdateBoardRequest $request, Board $board): RedirectResponse
    {
        $board->update($request->validated());

        return redirect()->route('boards.show', $board)
            ->with('status', 'Board updated.');
    }

    public function destroy(Board $board): RedirectResponse
    {
        $this->authorize('delete', $board);

        $board->delete();

        return redirect()->route('boards.index')
            ->with('status', 'Board deleted.');
    }
}
