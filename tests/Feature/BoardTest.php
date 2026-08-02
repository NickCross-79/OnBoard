<?php

namespace Tests\Feature;

use App\Models\Board;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class BoardTest extends TestCase
{
    use RefreshDatabase;

    private function boardWithMembers(): array
    {
        $owner = User::factory()->create();
        $editor = User::factory()->create();
        $viewer = User::factory()->create();
        $stranger = User::factory()->create();

        $board = Board::factory()->for($owner, 'owner')->create();
        $board->members()->attach($owner, ['role' => Board::ROLE_OWNER]);
        $board->members()->attach($editor, ['role' => Board::ROLE_EDITOR]);
        $board->members()->attach($viewer, ['role' => Board::ROLE_VIEWER]);

        return [$board, $owner, $editor, $viewer, $stranger];
    }

    public function test_guests_are_redirected_to_login(): void
    {
        $this->get('/boards')->assertRedirect('/login');
    }

    public function test_user_can_create_a_board_and_becomes_owner_member(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)
            ->post('/boards', ['name' => 'Roadmap', 'description' => 'Q4 work'])
            ->assertRedirect();

        $board = Board::firstWhere('name', 'Roadmap');
        $this->assertTrue($board->owner->is($user));
        $this->assertSame(Board::ROLE_OWNER, $board->memberRole($user));
    }

    public function test_members_can_view_a_board_but_strangers_cannot(): void
    {
        [$board, $owner, $editor, $viewer, $stranger] = $this->boardWithMembers();

        $this->actingAs($owner)->get("/boards/{$board->id}")->assertOk();
        $this->actingAs($editor)->get("/boards/{$board->id}")->assertOk();
        $this->actingAs($viewer)->get("/boards/{$board->id}")->assertOk();
        $this->actingAs($stranger)->get("/boards/{$board->id}")->assertForbidden();
    }

    public function test_only_owner_and_editor_can_update_board(): void
    {
        [$board, $owner, $editor, $viewer] = $this->boardWithMembers();

        $this->actingAs($editor)
            ->patch("/boards/{$board->id}", ['name' => 'Renamed'])
            ->assertRedirect();
        $this->assertSame('Renamed', $board->fresh()->name);

        $this->actingAs($viewer)
            ->patch("/boards/{$board->id}", ['name' => 'Nope'])
            ->assertForbidden();
    }

    public function test_only_owner_can_delete_board(): void
    {
        [$board, $owner, $editor] = $this->boardWithMembers();

        $this->actingAs($editor)->delete("/boards/{$board->id}")->assertForbidden();

        $this->actingAs($owner)->delete("/boards/{$board->id}")->assertRedirect('/boards');
        $this->assertDatabaseMissing('boards', ['id' => $board->id]);
    }

    public function test_only_owner_can_manage_members(): void
    {
        [$board, $owner, $editor, $viewer, $stranger] = $this->boardWithMembers();

        $this->actingAs($editor)
            ->post("/boards/{$board->id}/members", ['email' => $stranger->email, 'role' => 'viewer'])
            ->assertForbidden();

        $this->actingAs($owner)
            ->post("/boards/{$board->id}/members", ['email' => $stranger->email, 'role' => 'editor'])
            ->assertRedirect();

        $this->assertSame(Board::ROLE_EDITOR, $board->fresh()->memberRole($stranger));
    }

    public function test_owner_cannot_be_removed_or_demoted(): void
    {
        [$board, $owner] = $this->boardWithMembers();

        $this->actingAs($owner)
            ->delete("/boards/{$board->id}/members/{$owner->id}")
            ->assertStatus(422);

        $this->actingAs($owner)
            ->patch("/boards/{$board->id}/members/{$owner->id}", ['role' => 'viewer'])
            ->assertStatus(422);
    }

    public function test_index_lists_only_boards_the_user_belongs_to(): void
    {
        [$board, $owner, $editor, $viewer, $stranger] = $this->boardWithMembers();
        $other = Board::factory()->create(['name' => 'Secret Plans']);

        $this->actingAs($editor)->get('/boards')
            ->assertOk()
            ->assertSee($board->name)
            ->assertDontSee('Secret Plans');
    }
}
