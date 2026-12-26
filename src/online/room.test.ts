import { describe, expect, it } from 'vitest';
import { HOUSE_RULES, standings } from '../engine';
import { seededRandom } from '../cards/deck';
import { cardId } from '../cards/deck';
import { isRoomCode, makeRoomCode, normalizeRoomCode, parseClientMessage, type RoomView, type ServerMessage } from './protocol';
import { GameRoom, type Connection, type RoomClock } from './room';

class FakeClock implements RoomClock {
  t = 1_000;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private nextId = 0;
  now = () => this.t;
  schedule = (fn: () => void, ms: number) => {
    const id = this.nextId++;
    this.timers.push({ at: this.t + ms, fn, id });
    return () => {
      this.timers = this.timers.filter((x) => x.id !== id);
    };
  };
  get pending() {
    return this.timers.length;
  }
  /** Move time forward, running timers as they come due. */
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }
}

class FakeConn implements Connection {
  messages: ServerMessage[] = [];
  constructor(readonly id: string) {}
  send = (m: ServerMessage) => {
    this.messages.push(m);
  };
  get view(): RoomView {
    const last = [...this.messages].reverse().find((m) => m.type === 'state');
    return (last as { view: RoomView }).view;
  }
  get errors() {
    return this.messages.filter((m) => m.type === 'error').map((m) => (m as { message: string }).message);
  }
  get welcome() {
    return this.messages.find((m) => m.type === 'welcome') as { seat: number; token: string } | undefined;
  }
}

function setup(players = ['Seth', 'Mom'], { takeoverDelay = 0 } = {}) {
  const clock = new FakeClock();
  const room = new GameRoom('ABCDE', { clock, random: seededRandom(3), botDelay: 100, takeoverDelay });
  const conns = players.map((name, i) => {
    const c = new FakeConn(`c${i}`);
    room.connect(c);
    room.receive(c, { type: 'join', name });
    return c;
  });
  return { clock, room, conns };
}

/** Each human taps Ready if play is paused, or plays their first legal card (or bids 0) on their turn. */
function humansAct(room: GameRoom, conns: FakeConn[], { ready = true } = {}) {
  for (const c of conns) {
    const v = c.view;
    if (v.phase !== 'playing' || !v.hand || v.you === null) continue;
    if (v.waiting) {
      if (ready && !v.waiting.ready[v.you]) room.receive(c, { type: 'ready' });
      continue;
    }
    if (v.hand.turn !== v.you) continue;
    if (v.hand.phase === 'bidding') room.receive(c, { type: 'bid', value: 0 });
    else if (v.hand.phase === 'playing' && v.hand.legal[0]) room.receive(c, { type: 'play', card: v.hand.legal[0] });
  }
}

describe('room codes and messages', () => {
  it('makes readable codes and parses messages safely', () => {
    const code = makeRoomCode(seededRandom(1));
    expect(isRoomCode(code)).toBe(true);
    expect(isRoomCode('ABC0O')).toBe(false);
    expect(normalizeRoomCode(' ab-cde ')).toBe('ABCDE');
    expect(parseClientMessage('{"type":"start"}')).toEqual({ type: 'start' });
    expect(parseClientMessage('nope')).toBeNull();
    expect(parseClientMessage('{"x":1}')).toBeNull();
    expect(parseClientMessage('null')).toBeNull();
  });
});

describe('lobby', () => {
  it('seats players, makes the first one host, and keeps names unique', () => {
    const { conns, room } = setup(['Seth', 'seth', '  ']);
    expect(conns.map((c) => c.welcome?.seat)).toEqual([0, 1, 2]);
    expect(conns[0]!.view).toMatchObject({ code: 'ABCDE', phase: 'lobby', hostSeat: 0, you: 0 });
    expect(conns[0]!.view.seats.map((s) => s.name)).toEqual(['Seth', 'seth 2', 'Player']);
    expect(room.empty).toBe(false);
    // Someone who only opened the link can see the lobby before joining.
    const watcher = new FakeConn('w');
    room.connect(watcher);
    expect(watcher.view.you).toBeNull();
    room.receive(conns[0]!, { type: 'join', name: 'again' });
    expect(conns[0]!.errors).toContain("You're already in this game.");
  });

  it('only the host can add bots, remove seats, change rules and start', () => {
    const { conns, room } = setup();
    const [host, guest] = conns as [FakeConn, FakeConn];
    room.receive(guest, { type: 'addBot' });
    expect(guest.errors).toContain('Only the host can do that.');
    room.receive(host, { type: 'start' });
    expect(host.errors).toContain('You need at least 3 players (add bots to fill seats).');
    room.receive(host, { type: 'addBot' });
    room.receive(host, { type: 'addBot' });
    expect(host.view.seats.map((s) => [s.name, s.kind])).toEqual([
      ['Seth', 'human'],
      ['Mom', 'human'],
      ['Ada', 'bot'],
      ['Bix', 'bot'],
    ]);
    room.receive(host, { type: 'removeSeat', seat: 3 });
    room.receive(host, { type: 'removeSeat', seat: 0 });
    expect(host.errors).toContain("You can't remove yourself — use Leave.");
    room.receive(host, { type: 'removeSeat', seat: 9 });
    expect(host.errors).toContain('No such seat.');
    room.receive(host, { type: 'setRules', rules: { ...HOUSE_RULES, maxHandSize: 3 } });
    expect(guest.view.rules.maxHandSize).toBe(3);
    room.receive(host, { type: 'removeSeat', seat: 1 });
    expect(guest.errors).toContain('The host removed you from the game.');
    expect(host.view.seats).toHaveLength(2);
  });

  it('fills to ten seats at most', () => {
    const { conns, room } = setup(['Host']);
    for (let i = 0; i < 9; i++) room.receive(conns[0]!, { type: 'addBot' });
    room.receive(conns[0]!, { type: 'addBot' });
    expect(conns[0]!.errors).toContain('A game can have at most 10 players.');
    const late = new FakeConn('late');
    room.connect(late);
    room.receive(late, { type: 'join', name: 'Late' });
    expect(late.errors).toContain('This game is full.');
    expect(conns[0]!.view.seats.at(-1)!.name).toBe('Iris');
  });

  it('leaving the lobby frees the seat and passes hosting on', () => {
    const { conns, room } = setup(['Seth', 'Mom', 'Dad']);
    room.receive(conns[0]!, { type: 'leave' });
    expect(conns[1]!.view.seats.map((s) => s.name)).toEqual(['Mom', 'Dad']);
    expect(conns[1]!.view.hostSeat).toBe(0);
    room.receive(conns[0]!, { type: 'leave' }); // not seated any more: ignored
    room.disconnect(conns[1]!);
    expect(conns[2]!.view.hostSeat).toBe(1);
  });

  it('rejects unknown messages', () => {
    const { conns, room } = setup();
    room.receive(conns[0]!, { type: 'nope' } as never);
    expect(conns[0]!.errors).toContain('Unknown message.');
  });
});

describe('a game in progress', () => {
  function started(handSize = 2, options: { takeoverDelay?: number } = {}) {
    const s = setup(['Seth', 'Mom'], options);
    s.room.receive(s.conns[0]!, { type: 'setRules', rules: { ...HOUSE_RULES, maxHandSize: handSize } });
    s.room.receive(s.conns[0]!, { type: 'addBot' });
    s.room.receive(s.conns[0]!, { type: 'start' });
    return s;
  }

  it('deals a hand to each player and never reveals anyone else’s cards', () => {
    const { conns } = started(10);
    const [a, b] = conns.map((c) => c.view) as [RoomView, RoomView];
    expect(a.phase).toBe('playing');
    expect(a.hand!.yourHand).toHaveLength(10);
    expect(a.hand!.cardCounts).toEqual([10, 10, 10]);
    expect(a.game!.players).toEqual(['Seth', 'Mom', 'Ada']);
    for (const m of conns[0]!.messages) expect(JSON.stringify(m)).not.toMatch(/"hands"/);
    // Two decks hold identical copies, so compare exact cards (with deck copy).
    const mine = new Set(a.hand!.yourHand.map(cardId));
    expect(b.hand!.yourHand.some((c) => mine.has(cardId(c)))).toBe(false);
  });

  it('checks turns and moves, lets bots play, pauses on finished tricks, and plays to the end', () => {
    const { conns, room, clock } = started(2);
    const outOfTurn = conns.find((c) => c.view.hand!.turn !== c.view.you)!;
    room.receive(outOfTurn, { type: 'bid', value: 1 });
    expect(outOfTurn.errors.at(-1)).toMatch(/isn't your turn|Bidding/);

    let sawPause = false;
    for (let i = 0; i < 500 && conns[0]!.view.phase === 'playing'; i++) {
      const v = conns[0]!.view;
      if (v.hand?.showingTrick) {
        sawPause = true;
        expect(v.waiting?.kind).toBe('trick');
        expect(v.hand.legal).toEqual([]);
        // Moves are refused while the finished trick is on the table.
        const turnConn = conns.find((c) => c.view.you === v.hand!.turn);
        if (turnConn && v.hand.phase === 'playing') {
          room.receive(turnConn, { type: 'play', card: turnConn.view.hand!.yourHand[0]! });
          expect(turnConn.errors.at(-1)).toBe('One moment — waiting for everyone to be ready.');
        }
      }
      humansAct(room, conns);
      clock.advance(100);
    }
    expect(sawPause).toBe(true);
    const end = conns[0]!.view;
    expect(end.phase).toBe('finished');
    expect(end.hand).toBeNull();
    expect(end.game!.status).toBe('finished');
    expect(end.game!.rounds.every((r) => r.phase === 'complete')).toBe(true);
    expect(standings(end.game!)).toHaveLength(3);
    expect(clock.pending).toBe(0);
  });

  /** Play (tapping Ready through trick pauses) until the room pauses for `kind` with the hand in `phase`. */
  function playUntil(s: ReturnType<typeof started>, stop: (v: RoomView) => boolean) {
    for (let i = 0; i < 400 && !stop(s.conns[0]!.view); i++) {
      humansAct(s.room, s.conns);
      s.clock.advance(100);
    }
    return s.conns[0]!.view;
  }

  it('after a trick, waits for every person to tap Ready — bots never hold it up', () => {
    const s = started(2);
    const v = playUntil(s, (x) => x.waiting?.kind === 'trick');
    expect(v.waiting!.ready).toEqual([false, false, true]);
    s.clock.advance(60_000);
    expect(s.conns[0]!.view.waiting?.kind).toBe('trick'); // no timer: it waits
    s.room.receive(s.conns[0]!, { type: 'ready' });
    expect(s.conns[1]!.view.waiting!.ready).toEqual([true, false, true]);
    s.room.receive(s.conns[1]!, { type: 'ready' });
    expect(s.conns[0]!.view.waiting).toBeNull();
    expect(s.conns[0]!.view.hand!.showingTrick).toBe(false);
    s.room.receive(s.conns[1]!, { type: 'ready' }); // a late tap is ignored
    expect(s.conns[1]!.errors).toEqual([]);
  });

  it('after the last trick comes the scoreboard pause, then the next deal', () => {
    const s = started(2);
    const v = playUntil(s, (x) => x.waiting?.kind === 'round');
    expect(v.hand!.phase).toBe('done');
    expect(v.hand!.showingTrick).toBe(false);
    expect(v.game!.currentRound).toBe(0);
    expect(v.game!.rounds[0]!.phase).toBe('complete');
    for (const c of s.conns) s.room.receive(c, { type: 'ready' });
    expect(s.conns[0]!.view.waiting).toBeNull();
    expect(s.conns[0]!.view.game!.currentRound).toBe(1);
    expect(s.conns[0]!.view.hand!.yourHand).toHaveLength(1);
  });

  it('the host can carry on without everyone; others cannot', () => {
    const s = started(2);
    playUntil(s, (x) => x.waiting?.kind === 'trick');
    s.room.receive(s.conns[1]!, { type: 'continue' });
    expect(s.conns[1]!.errors.at(-1)).toBe('Only the host can do that.');
    s.room.receive(s.conns[0]!, { type: 'continue' });
    expect(s.conns[0]!.view.waiting).toBeNull();
    s.room.receive(s.conns[0]!, { type: 'continue' }); // nothing to skip: ignored
    expect(s.conns[0]!.errors).toEqual([]);
  });

  it('someone dropping out while everyone else is ready lets play go on', () => {
    const s = started(2);
    playUntil(s, (x) => x.waiting?.kind === 'trick');
    s.room.receive(s.conns[0]!, { type: 'ready' });
    s.room.disconnect(s.conns[1]!);
    expect(s.conns[0]!.view.waiting).toBeNull();
  });

  it('with nobody connected, a paused table stays paused', () => {
    const s = started(2);
    playUntil(s, (x) => x.waiting?.kind === 'trick');
    s.room.receive(s.conns[0]!, { type: 'leave' });
    s.room.disconnect(s.conns[1]!);
    s.clock.advance(60_000);
    const watcher = new FakeConn('w');
    s.room.connect(watcher);
    expect(watcher.view.waiting!.ready).toEqual([true, true, true]);
    expect(s.clock.pending).toBe(0);
  });

  it('a bot plays for someone who leaves; they reclaim the seat with their link token', () => {
    const { conns, room, clock } = started(3);
    const mom = conns[1]!;
    const token = mom.welcome!.token;
    room.disconnect(mom);
    expect(conns[0]!.view.seats[1]).toMatchObject({ connected: false, botPlaying: true });
    // Everyone else plays; Mom's seat keeps moving without her.
    for (let i = 0; i < 40 && conns[0]!.view.hand?.bids[1] === null; i++) {
      humansAct(room, [conns[0]!]);
      clock.advance(100);
    }
    expect(conns[0]!.view.hand!.bids[1]).not.toBeNull();

    const back = new FakeConn('mom-again');
    room.connect(back);
    room.receive(back, { type: 'join', name: 'ignored', token });
    expect(back.welcome).toEqual({ type: 'welcome', seat: 1, token });
    expect(back.view.you).toBe(1);
    expect(conns[0]!.view.seats[1]).toMatchObject({ name: 'Mom', connected: true, botPlaying: false });
  });

  it('a dropped player keeps their seat for a minute before a bot plays for them', () => {
    const { conns, room, clock } = started(3, { takeoverDelay: 60_000 });
    room.disconnect(conns[1]!);
    expect(conns[0]!.view.seats[1]).toMatchObject({ connected: false, botPlaying: false });
    // Everyone else moves; Mom's turn waits for her while she's away for 30 seconds.
    for (let i = 0; i < 300; i++) {
      humansAct(room, [conns[0]!]);
      clock.advance(100);
    }
    expect(conns[0]!.view.hand!.turn).toBe(1);
    expect(conns[0]!.view.hand!.bids[1]).toBeNull();
    // After the minute is up a bot steps in.
    clock.advance(30_000);
    expect(conns[0]!.view.seats[1]!.botPlaying).toBe(true);
    clock.advance(100);
    expect(conns[0]!.view.hand!.bids[1]).not.toBeNull();
  });

  it('a host who comes back within the minute keeps hosting and their seat', () => {
    const { conns, room, clock } = started(3, { takeoverDelay: 60_000 });
    const token = conns[0]!.welcome!.token;
    room.disconnect(conns[0]!);
    clock.advance(30_000);
    expect(conns[1]!.view.hostSeat).toBe(0);
    const back = new FakeConn('seth-again');
    room.connect(back);
    room.receive(back, { type: 'join', name: 'Seth', token });
    clock.advance(60_000);
    expect(back.view.hostSeat).toBe(0);
    expect(back.view.seats[0]).toMatchObject({ connected: true, botPlaying: false });
  });

  it('hosting moves on once a dropped host has been gone a minute', () => {
    const { conns, room, clock } = started(3, { takeoverDelay: 60_000 });
    room.disconnect(conns[0]!);
    clock.advance(59_000);
    expect(conns[1]!.view.hostSeat).toBe(0);
    clock.advance(2_000);
    expect(conns[1]!.view.hostSeat).toBe(1);
  });

  it('opening your seat on a second device takes over from the first', () => {
    const { conns, room } = started(3);
    const second = new FakeConn('tab2');
    room.connect(second);
    room.receive(second, { type: 'join', name: 'x', token: conns[0]!.welcome!.token });
    expect(conns[0]!.errors).toContain('This seat was opened on another device.');
    expect(second.view.you).toBe(0);
  });

  it('turns away newcomers once the game has started, and leaving mid-game hands the seat to a bot', () => {
    const { conns, room } = started(3);
    const late = new FakeConn('late');
    room.connect(late);
    room.receive(late, { type: 'join', name: 'Late' });
    expect(late.errors.at(-1)).toMatch(/already started/);
    room.receive(conns[1]!, { type: 'leave' });
    expect(conns[0]!.view.seats[1]!.botPlaying).toBe(true);
    room.receive(late, { type: 'bid', value: 1 });
    expect(late.errors.at(-1)).toBe("You don't have a seat in this game.");
    room.receive(conns[0]!, { type: 'addBot' });
    expect(conns[0]!.errors.at(-1)).toBe('The game has already started.');
    room.receive(conns[0]!, { type: 'rematch' });
    expect(conns[0]!.errors.at(-1)).toBe('The game is still going.');
  });

  it('answers a ping with a pong', () => {
    const { conns, room } = setup(['A']);
    const sent: unknown[] = [];
    const conn = conns[0]!;
    const original = conn.send.bind(conn);
    conn.send = (m) => {
      sent.push(m);
      original(m);
    };
    room.receive(conn, { type: 'ping' });
    expect(sent).toEqual([{ type: 'pong' }]);
  });

  it('continue only works during a game', () => {
    const { conns, room } = setup(['A', 'B', 'C']);
    room.receive(conns[0]!, { type: 'continue' });
    expect(conns[0]!.errors.at(-1)).toBe('The game is not in progress.');
    room.receive(conns[0]!, { type: 'ready' }); // ignored in the lobby
    expect(conns[0]!.errors).toHaveLength(1);
  });

  it('the host can start a rematch after the game; the deal moves on', () => {
    const { conns, room, clock } = started(1);
    for (let i = 0; i < 200 && conns[0]!.view.phase === 'playing'; i++) {
      humansAct(room, conns);
      clock.advance(100);
    }
    const first = conns[0]!.view.game!.firstDealer;
    room.receive(conns[1]!, { type: 'rematch' });
    expect(conns[1]!.errors.at(-1)).toBe('Only the host can do that.');
    room.receive(conns[0]!, { type: 'rematch' });
    expect(conns[0]!.view.phase).toBe('playing');
    expect(conns[0]!.view.game!.firstDealer).toBe((first + 1) % 3);
    room.receive(conns[0]!, { type: 'bid', value: 0 });
    room.receive(conns[0]!, { type: 'start' });
    expect(conns[0]!.errors.at(-1)).toBe('The game has already started.');
  });

  it('caps the hand size to what the decks allow and refuses moves outside a game', () => {
    const s = setup(['A', 'B', 'C']);
    s.room.receive(s.conns[0]!, { type: 'bid', value: 0 });
    expect(s.conns[0]!.errors.at(-1)).toBe('The game is not in progress.');
    s.room.receive(s.conns[0]!, { type: 'setRules', rules: { ...HOUSE_RULES, decks: 1, maxHandSize: 40 } });
    s.room.receive(s.conns[0]!, { type: 'start' });
    expect(s.conns[0]!.view.rules.maxHandSize).toBe(17);
  });

  it('closes cleanly and reports when empty', () => {
    const { conns, room, clock } = started(2);
    for (const c of conns) room.disconnect(c);
    expect(room.empty).toBe(true);
    room.close();
    expect(clock.pending).toBe(0);
    room.disconnect(new FakeConn('never-joined'));
  });

  it('rethrows unexpected errors (they are not game-rule problems to show the player)', () => {
    const { room } = started(2);
    const broken: Connection = {
      id: 'broken',
      send: (m) => {
        if (m.type === 'error') throw new Error('socket closed');
      },
    };
    room.connect(broken);
    expect(() => room.receive(broken, { type: 'join', name: 'x' })).toThrow('socket closed');
  });
});
