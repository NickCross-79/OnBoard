<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreBoardMemberRequest;
use App\Http\Requests\UpdateBoardMemberRequest;
use App\Models\Board;
use App\Models\User;
use App\Services\ActivityLogger;
use Illuminate\Http\RedirectResponse;

class BoardMemberController extends Controller
{
    public function __construct(private ActivityLogger $activity)
    {
    }

    public function store(StoreBoardMemberRequest $request, Board $board): RedirectResponse
    {
        $user = User::where('email', $request->validated('email'))->firstOrFail();

        if ($board->isMember($user)) {
            return back()->withErrors(['email' => 'That user is already a member of this board.']);
        }

        $board->members()->attach($user, ['role' => $request->validated('role')]);

        $this->activity->log($board, $request->user(), 'member.added', null, [
            'member' => $user->name,
            'role' => $request->validated('role'),
        ]);

        return back()->with('status', 'Member added.');
    }

    public function update(UpdateBoardMemberRequest $request, Board $board, User $user): RedirectResponse
    {
        abort_if($user->id === $board->user_id, 422, 'The board owner’s role cannot be changed.');

        $board->members()->updateExistingPivot($user->id, ['role' => $request->validated('role')]);

        $this->activity->log($board, $request->user(), 'member.updated', null, [
            'member' => $user->name,
            'role' => $request->validated('role'),
        ]);

        return back()->with('status', 'Member role updated.');
    }

    public function destroy(Board $board, User $user): RedirectResponse
    {
        $this->authorize('manageMembers', $board);

        abort_if($user->id === $board->user_id, 422, 'The board owner cannot be removed.');

        $board->members()->detach($user->id);

        $this->activity->log($board, request()->user(), 'member.removed', null, [
            'member' => $user->name,
        ]);

        return back()->with('status', 'Member removed.');
    }
}
