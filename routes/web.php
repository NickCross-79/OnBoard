<?php

use App\Http\Controllers\BoardController;
use App\Http\Controllers\BoardMemberController;
use App\Http\Controllers\BoardStateController;
use App\Http\Controllers\CardController;
use App\Http\Controllers\CardMoveController;
use App\Http\Controllers\ColumnController;
use App\Http\Controllers\ProfileController;
use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return auth()->check()
        ? redirect()->route('boards.index')
        : view('welcome');
});

Route::get('/dashboard', function () {
    return redirect()->route('boards.index');
})->middleware(['auth', 'verified'])->name('dashboard');

Route::middleware('auth')->group(function () {
    Route::resource('boards', BoardController::class);
    Route::get('boards/{board}/state', BoardStateController::class)->name('boards.state');

    Route::post('boards/{board}/members', [BoardMemberController::class, 'store'])->name('boards.members.store');
    Route::patch('boards/{board}/members/{user}', [BoardMemberController::class, 'update'])->name('boards.members.update');
    Route::delete('boards/{board}/members/{user}', [BoardMemberController::class, 'destroy'])->name('boards.members.destroy');

    Route::post('boards/{board}/columns', [ColumnController::class, 'store'])->name('columns.store');
    Route::patch('columns/{column}', [ColumnController::class, 'update'])->name('columns.update');
    Route::delete('columns/{column}', [ColumnController::class, 'destroy'])->name('columns.destroy');

    Route::post('columns/{column}/cards', [CardController::class, 'store'])->name('cards.store');
    Route::patch('cards/{card}', [CardController::class, 'update'])->name('cards.update');
    Route::delete('cards/{card}', [CardController::class, 'destroy'])->name('cards.destroy');
    Route::patch('cards/{card}/move', CardMoveController::class)->name('cards.move');

    Route::get('/profile', [ProfileController::class, 'edit'])->name('profile.edit');
    Route::patch('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::delete('/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');
});

require __DIR__.'/auth.php';
