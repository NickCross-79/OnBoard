<?php

namespace App\Policies;

use App\Models\Board;
use App\Models\User;

class BoardPolicy
{
    public function viewAny(User $user): bool
    {
        return true;
    }

    public function view(User $user, Board $board): bool
    {
        return $board->isMember($user);
    }

    public function create(User $user): bool
    {
        return true;
    }

    public function update(User $user, Board $board): bool
    {
        return $board->canEdit($user);
    }

    public function delete(User $user, Board $board): bool
    {
        return $user->id === $board->user_id;
    }

    /**
     * Create, edit, move, and delete columns and cards on the board.
     */
    public function manageCards(User $user, Board $board): bool
    {
        return $board->canEdit($user);
    }

    /**
     * Invite, re-role, and remove board members.
     */
    public function manageMembers(User $user, Board $board): bool
    {
        return $user->id === $board->user_id;
    }
}
