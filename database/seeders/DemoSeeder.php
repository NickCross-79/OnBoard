<?php

namespace Database\Seeders;

use App\Models\Board;
use App\Models\CardActivity;
use App\Models\User;
use Illuminate\Database\Seeder;

class DemoSeeder extends Seeder
{
    /**
     * Seed two demo boards with realistic columns, cards, members, and
     * activity so the app is explorable immediately after `migrate --seed`.
     * All demo accounts use the password "password".
     */
    public function run(): void
    {
        $alice = User::factory()->create(['name' => 'Alice Nguyen', 'email' => 'alice@example.com']);
        $ben = User::factory()->create(['name' => 'Ben Ortiz', 'email' => 'ben@example.com']);
        $carol = User::factory()->create(['name' => 'Carol Smith', 'email' => 'carol@example.com']);
        $dev = User::factory()->create(['name' => 'Devon Park', 'email' => 'devon@example.com']);

        $this->seedBoard(
            owner: $alice,
            members: [$ben->id => Board::ROLE_EDITOR, $carol->id => Board::ROLE_EDITOR, $dev->id => Board::ROLE_VIEWER],
            name: 'Product Launch',
            description: 'Everything needed to ship v1.0 to the public.',
            columns: [
                'To Do' => [
                    ['title' => 'Write launch blog post', 'assignee' => $carol, 'due' => 4],
                    ['title' => 'Prepare press kit', 'assignee' => null, 'due' => 6],
                    ['title' => 'Draft onboarding emails', 'assignee' => $ben, 'due' => null],
                ],
                'Doing' => [
                    ['title' => 'Fix signup flow bug', 'assignee' => $ben, 'due' => 1, 'description' => 'Users with a + in their email cannot register.'],
                    ['title' => 'Finalize pricing page copy', 'assignee' => $alice, 'due' => 2],
                ],
                'Review' => [
                    ['title' => 'Landing page redesign PR', 'assignee' => $carol, 'due' => -1, 'description' => 'Waiting on design sign-off.'],
                ],
                'Done' => [
                    ['title' => 'Set up production hosting', 'assignee' => $alice, 'due' => null],
                    ['title' => 'Buy domain', 'assignee' => $alice, 'due' => null],
                ],
            ],
        );

        $this->seedBoard(
            owner: $ben,
            members: [$alice->id => Board::ROLE_EDITOR, $dev->id => Board::ROLE_EDITOR],
            name: 'Website Redesign',
            description: 'Refresh of the marketing site for Q4.',
            columns: [
                'Backlog' => [
                    ['title' => 'Audit current page performance', 'assignee' => $dev, 'due' => null],
                    ['title' => 'Collect testimonial quotes', 'assignee' => null, 'due' => 9],
                    ['title' => 'Accessibility pass on nav', 'assignee' => $alice, 'due' => null],
                ],
                'In Progress' => [
                    ['title' => 'New hero illustration', 'assignee' => $dev, 'due' => 3],
                    ['title' => 'Migrate blog to new layout', 'assignee' => $ben, 'due' => 5, 'description' => 'Old posts need frontmatter cleanup.'],
                ],
                'Shipped' => [
                    ['title' => 'Dark mode toggle', 'assignee' => $dev, 'due' => null],
                ],
            ],
        );
    }

    /**
     * @param  array<int, string>  $members  user id => role
     * @param  array<string, array<int, array{title: string, assignee: ?User, due: ?int, description?: string}>>  $columns
     */
    private function seedBoard(User $owner, array $members, string $name, string $description, array $columns): void
    {
        $board = Board::create([
            'user_id' => $owner->id,
            'name' => $name,
            'description' => $description,
        ]);

        $board->members()->attach($owner, ['role' => Board::ROLE_OWNER]);
        foreach ($members as $userId => $role) {
            $board->members()->attach($userId, ['role' => $role]);
        }

        foreach (array_keys($columns) as $index => $columnName) {
            $column = $board->columns()->create(['name' => $columnName, 'position' => $index]);

            foreach ($columns[$columnName] as $position => $card) {
                $created = $column->cards()->create([
                    'title' => $card['title'],
                    'description' => $card['description'] ?? null,
                    'position' => $position,
                    'due_date' => $card['due'] !== null ? now()->addDays($card['due'])->toDateString() : null,
                    'assignee_id' => $card['assignee']?->id,
                ]);

                CardActivity::forceCreate([
                    'board_id' => $board->id,
                    'card_id' => $created->id,
                    'user_id' => $owner->id,
                    'action' => 'card.created',
                    'meta' => ['card' => $created->title, 'column' => $columnName],
                    'created_at' => now()->subDays(rand(1, 5))->subMinutes(rand(0, 600)),
                ]);
            }
        }
    }
}
