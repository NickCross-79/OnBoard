<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasManyThrough;

class Board extends Model
{
    use HasFactory;

    public const ROLE_OWNER = 'owner';
    public const ROLE_EDITOR = 'editor';
    public const ROLE_VIEWER = 'viewer';

    public const ROLES = [self::ROLE_OWNER, self::ROLE_EDITOR, self::ROLE_VIEWER];

    protected $fillable = ['user_id', 'name', 'description'];

    public function owner(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function members(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'board_members')
            ->withPivot('role')
            ->withTimestamps();
    }

    public function columns(): HasMany
    {
        return $this->hasMany(Column::class)->orderBy('position');
    }

    public function cards(): HasManyThrough
    {
        return $this->hasManyThrough(Card::class, Column::class);
    }

    public function activities(): HasMany
    {
        return $this->hasMany(CardActivity::class)->latest();
    }

    public function memberRole(User $user): ?string
    {
        if ($user->id === $this->user_id) {
            return self::ROLE_OWNER;
        }

        return $this->members->firstWhere('id', $user->id)?->pivot->role;
    }

    public function isMember(User $user): bool
    {
        return $this->memberRole($user) !== null;
    }

    public function canEdit(User $user): bool
    {
        return in_array($this->memberRole($user), [self::ROLE_OWNER, self::ROLE_EDITOR], true);
    }
}
