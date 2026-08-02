<?php

namespace Tests\Feature;

use App\Models\Board;
use App\Models\Card;
use App\Models\Column;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CardTest extends TestCase
{
    use RefreshDatabase;

    private Board $board;

    private Column $column;

    private User $editor;

    private User $viewer;

    protected function setUp(): void
    {
        parent::setUp();

        $owner = User::factory()->create();
        $this->editor = User::factory()->create();
        $this->viewer = User::factory()->create();

        $this->board = Board::factory()->for($owner, 'owner')->create();
        $this->board->members()->attach($owner, ['role' => Board::ROLE_OWNER]);
        $this->board->members()->attach($this->editor, ['role' => Board::ROLE_EDITOR]);
        $this->board->members()->attach($this->viewer, ['role' => Board::ROLE_VIEWER]);

        $this->column = Column::factory()->for($this->board)->create();
    }

    public function test_editor_can_create_a_card_appended_to_the_column(): void
    {
        Card::factory()->for($this->column)->create(['position' => 0]);

        $this->actingAs($this->editor)
            ->post("/columns/{$this->column->id}/cards", ['title' => 'New card'])
            ->assertRedirect();

        $card = Card::firstWhere('title', 'New card');
        $this->assertSame(1, $card->position);
    }

    public function test_viewer_cannot_create_update_or_delete_cards(): void
    {
        $card = Card::factory()->for($this->column)->create();

        $this->actingAs($this->viewer)
            ->post("/columns/{$this->column->id}/cards", ['title' => 'Nope'])
            ->assertForbidden();

        $this->actingAs($this->viewer)
            ->patch("/cards/{$card->id}", ['title' => 'Nope'])
            ->assertForbidden();

        $this->actingAs($this->viewer)
            ->delete("/cards/{$card->id}")
            ->assertForbidden();
    }

    public function test_editor_can_update_and_delete_cards(): void
    {
        $card = Card::factory()->for($this->column)->create();

        $this->actingAs($this->editor)
            ->patch("/cards/{$card->id}", [
                'title' => 'Updated title',
                'due_date' => now()->addDays(3)->toDateString(),
                'assignee_id' => $this->editor->id,
            ])
            ->assertRedirect();

        $card->refresh();
        $this->assertSame('Updated title', $card->title);
        $this->assertTrue($card->assignee->is($this->editor));

        $this->actingAs($this->editor)->delete("/cards/{$card->id}")->assertRedirect();
        $this->assertDatabaseMissing('cards', ['id' => $card->id]);
    }

    public function test_assignee_must_be_a_board_member(): void
    {
        $outsider = User::factory()->create();

        $this->actingAs($this->editor)
            ->post("/columns/{$this->column->id}/cards", [
                'title' => 'Card',
                'assignee_id' => $outsider->id,
            ])
            ->assertSessionHasErrors('assignee_id');
    }

    public function test_editor_can_manage_columns(): void
    {
        $this->actingAs($this->editor)
            ->post("/boards/{$this->board->id}/columns", ['name' => 'Blocked'])
            ->assertRedirect();

        $column = $this->board->columns()->firstWhere('name', 'Blocked');
        $this->assertNotNull($column);

        $this->actingAs($this->viewer)
            ->post("/boards/{$this->board->id}/columns", ['name' => 'Nope'])
            ->assertForbidden();

        $this->actingAs($this->editor)
            ->delete("/columns/{$column->id}")
            ->assertRedirect();
        $this->assertDatabaseMissing('columns', ['id' => $column->id]);
    }
}
