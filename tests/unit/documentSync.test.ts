import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { live, newPlanDoc, typeByKey, type PlanDoc } from '../../src/domain/schema';
import { addRecord } from '../../src/domain/schema';
import {
  DocumentMissingError,
  DocumentRemovedError,
  DocumentSync,
  LocalReplica,
  MemoryStorage,
  OtherOwnerError,
  type SaveResult,
  type SyncOptions,
} from 'drive-doc-sync';
import { planModel, type PlanNotice } from '../../src/domain/document';
import { migrate } from '../../src/domain/migrate';
import { testContext } from '../fixtures/builder';

/** MemoryStorage with switches: fail the next saves, or let a save skip the version check (the Drive race). */
class TestStorage extends MemoryStorage<PlanDoc> {
  failSaves: unknown[] = [];
  ignoreVersion = false;
  saves = 0;

  override async save(calendarId: string, doc: PlanDoc, baseVersion: string): Promise<SaveResult> {
    this.saves++;
    const failure = this.failSaves.shift();
    if (failure) throw failure;
    return super.save(calendarId, doc, this.ignoreVersion ? await this.version(calendarId) : baseVersion);
  }
}

class MapStore {
  readonly items = new Map<string, string>();
  getItem = (k: string) => this.items.get(k) ?? null;
  setItem = (k: string, v: string) => void this.items.set(k, v);
  removeItem = (k: string) => void this.items.delete(k);
}

const OWNER = 'sub-1';
const ctx = testContext();
const init = () => newPlanDoc({ googleSub: OWNER, personName: 'Me' }, ctx).doc;

function sync(storage: MemoryStorage<PlanDoc>, extra: Partial<SyncOptions<PlanDoc, PlanNotice>> = {}) {
  return new DocumentSync({ storage, model: planModel, init, owner: OWNER, saveDelayMs: 1500, ...extra });
}

/** Adds a planned annual-leave block, the way the editor does. */
function addBlock(s: DocumentSync<PlanDoc, PlanNotice>, start: string, note?: string) {
  s.update((d) => {
    const personId = live(d.people)[0]!.id;
    const typeId = typeByKey(d, 'annual')!.id;
    return addRecord(d, 'blocks', { personId, typeId, start, end: start, status: 'planned', ...(note && { note }) }, ctx).doc;
  });
}

async function storedBlocks(storage: MemoryStorage<PlanDoc>) {
  const [ref] = await storage.listFiles();
  return live((await storage.load(ref!.fileId)).doc.blocks)
    .map((b) => b.start)
    .sort();
}

const retryable = Object.assign(new Error('503'), { retryable: true });
const signin = Object.assign(new Error('expired'), { needsSignIn: true });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('DocumentSync', () => {
  it('creates my plan on first use and saves edits after the debounce', async () => {
    const storage = new TestStorage();
    const s = sync(storage);
    await s.open();
    addBlock(s, '2027-03-01');
    expect(s.getSnapshot().saveState).toBe('saving');
    await vi.advanceTimersByTimeAsync(1500);
    expect(s.getSnapshot().saveState).toBe('saved');
    expect(await storedBlocks(storage)).toEqual(['2027-03-01']);
  });

  it('keeps an edit made right before the page died, and saves it on the next open', async () => {
    const storage = new TestStorage();
    const store = new MapStore();
    const replica = () => new LocalReplica('r', planModel, undefined, store);
    const first = sync(storage, { replica: replica() });
    await first.open();
    addBlock(first, '2027-03-01'); // and the tab is closed 300 ms later: no save ever runs
    expect(await storedBlocks(storage)).toEqual([]);

    const next = sync(storage, { replica: replica() });
    await next.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(await storedBlocks(storage)).toEqual(['2027-03-01']);
    expect(replica().hasUnsaved()).toBe(false);
  });

  it('retries a failed save by itself, with growing delays', async () => {
    const storage = new TestStorage();
    const s = sync(storage);
    await s.open();
    storage.failSaves = [retryable, retryable];
    addBlock(s, '2027-03-01');
    await vi.advanceTimersByTimeAsync(1500);
    expect(s.getSnapshot().saveState).toBe('error');
    await vi.advanceTimersByTimeAsync(3000); // first retry after 2–3 s: fails again
    expect(storage.saves).toBe(2);
    await vi.advanceTimersByTimeAsync(5000); // second retry after 4–5 s: works
    expect(s.getSnapshot().saveState).toBe('saved');
    expect(await storedBlocks(storage)).toEqual(['2027-03-01']);
  });

  it('does not retry by itself what retrying cannot fix, but "try again" works', async () => {
    const storage = new TestStorage();
    const s = sync(storage);
    await s.open();
    storage.failSaves = [new Error('403 forbidden')];
    addBlock(s, '2027-03-01');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(storage.saves).toBe(1);
    expect(s.getSnapshot().saveState).toBe('error');
    await s.flush();
    expect(s.getSnapshot().saveState).toBe('saved');
  });

  it('asks to sign in again on an expired session, and keeps that state while editing', async () => {
    const storage = new TestStorage();
    const s = sync(storage);
    await s.open();
    storage.failSaves = [signin, signin];
    addBlock(s, '2027-03-01');
    await vi.advanceTimersByTimeAsync(1500);
    expect(s.getSnapshot().saveState).toBe('signin');
    addBlock(s, '2027-03-02');
    expect(s.getSnapshot().saveState).toBe('signin');
  });

  it('repairs an edit lost to two devices writing at the same moment', async () => {
    const storage = new TestStorage();
    const store = new MapStore();
    const phone = sync(storage, { replica: new LocalReplica('phone', planModel, undefined, store) });
    const laptop = sync(storage);
    await phone.open();
    await laptop.open();
    addBlock(phone, '2027-03-01');
    await phone.flush();
    // The laptop checked the version just before the phone wrote, then wrote over it.
    storage.ignoreVersion = true;
    addBlock(laptop, '2027-04-01');
    await laptop.flush();
    storage.ignoreVersion = false;
    expect(await storedBlocks(storage)).toEqual(['2027-04-01']);
    // The phone comes back into view: it sees a new version, merges, and saves its block back.
    await phone.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(await storedBlocks(storage)).toEqual(['2027-03-01', '2027-04-01']);
  });

  it('picks up what another device saved when the page comes back into view', async () => {
    const storage = new TestStorage();
    const a = sync(storage);
    const b = sync(storage);
    await a.open();
    await b.open();
    addBlock(a, '2027-03-01');
    await a.flush();
    await b.refresh();
    expect(live(b.getSnapshot().doc!.blocks).map((x) => x.start)).toEqual(['2027-03-01']);
    expect(b.dirty).toBe(false);
  });

  it('merges duplicate plan files into the oldest and removes the others', async () => {
    const storage = new TestStorage();
    const a = sync(storage);
    await a.open();
    addBlock(a, '2027-03-01');
    await a.flush();
    const other = init();
    const personId = live(other.people)[0]!.id;
    const withBlock = addRecord(
      other,
      'blocks',
      { personId, typeId: typeByKey(other, 'annual')!.id, start: '2027-05-01', end: '2027-05-01', status: 'planned' },
      ctx,
    ).doc;
    await storage.create(withBlock);

    const s = sync(storage);
    await s.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(await storage.listFiles()).toHaveLength(1);
    expect(await storedBlocks(storage)).toEqual(['2027-03-01', '2027-05-01']);
  });

  it('does not start an empty plan over one in the trash, unless asked', async () => {
    const storage = new TestStorage();
    const { fileId } = await storage.create(init());
    await storage.remove(fileId);
    const s = sync(storage);
    await s.open();
    expect(s.getSnapshot().loadError).toBeInstanceOf(DocumentRemovedError);
    await s.open('new');
    expect(s.getSnapshot().loadError).toBeNull();
    expect(await storage.listFiles()).toHaveLength(1);
  });

  it('refuses a plan file that belongs to another account', async () => {
    const storage = new TestStorage();
    await storage.create(newPlanDoc({ googleSub: 'someone-else', personName: 'X' }, ctx).doc);
    const s = sync(storage);
    await s.open();
    expect(s.getSnapshot().loadError).toBeInstanceOf(OtherOwnerError);
  });

  it('carries the demo plan into mine once, and says so', async () => {
    const storage = new TestStorage();
    const demo = new MemoryStorage<PlanDoc>();
    const d = new DocumentSync<PlanDoc, PlanNotice>({ storage: demo, model: planModel, init });
    await d.open();
    addBlock(d, '2027-07-01', 'beach');
    await d.close();
    const s = sync(storage, { carry: () => demo.latest() });
    await s.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(await storedBlocks(storage)).toEqual(['2027-07-01']);
    expect(s.getSnapshot().notices).toEqual([{ kind: 'carried', count: 1 }]);
  });

  it('saves what is left when closed (sign-out), and says whether everything got saved', async () => {
    const storage = new TestStorage();
    const s = sync(storage);
    await s.open();
    addBlock(s, '2027-03-01');
    expect(await s.close()).toBe(true);
    expect(await storedBlocks(storage)).toEqual(['2027-03-01']);

    const t = sync(storage);
    await t.open();
    storage.failSaves = [retryable];
    addBlock(t, '2027-03-02');
    expect(await t.close()).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(storage.saves).toBe(2); // closed: no retries behind the user's back
  });
});

/** The plan as storage has it now. */
async function storedDoc(storage: MemoryStorage<PlanDoc>) {
  const [ref] = await storage.listFiles();
  return (await storage.load(ref!.fileId)).doc;
}

/** A plan file another device created on its own, with its own ids, holding one planned day. */
function otherDevicesPlan(start: string): PlanDoc {
  const doc = init();
  const personId = live(doc.people)[0]!.id;
  return addRecord(doc, 'blocks', { personId, typeId: typeByKey(doc, 'annual')!.id, start, end: start, status: 'planned' }, ctx).doc;
}

describe('DocumentSync: plans made with other ids, and files that go away', () => {
  it('adds a duplicate plan file with its own ids as one person and one set of leave types', async () => {
    const storage = new TestStorage();
    await storage.create(otherDevicesPlan('2027-11-08'));
    await storage.create(otherDevicesPlan('2027-12-07'));
    const s = sync(storage);
    await s.open();
    await vi.advanceTimersByTimeAsync(0);
    const doc = await storedDoc(storage);
    const me = live(doc.people);
    expect(me).toHaveLength(1);
    expect(live(doc.leaveTypes).filter((t) => t.key === 'annual')).toHaveLength(1);
    // Both days are mine, of my annual-leave type: visible on every device.
    expect(
      live(doc.blocks)
        .map((b) => [b.start, b.personId, b.typeId])
        .sort(),
    ).toEqual([
      ['2027-11-08', me[0]!.id, typeByKey(doc, 'annual')!.id],
      ['2027-12-07', me[0]!.id, typeByKey(doc, 'annual')!.id],
    ]);
    expect(await storage.listFiles()).toHaveLength(1);
  });

  it('opens the plan even when a duplicate file cannot be read, and leaves that file alone', async () => {
    const storage = new (class extends TestStorage {
      override async load(id: string) {
        if (id === 'memory-2') throw new Error('not JSON');
        return super.load(id);
      }
    })();
    await storage.create(otherDevicesPlan('2027-11-08'));
    await storage.create(otherDevicesPlan('2027-12-07'));
    const s = sync(storage);
    await s.open();
    expect(s.getSnapshot().loadError).toBeNull();
    expect(live(s.getSnapshot().doc!.blocks).map((b) => b.start)).toEqual(['2027-11-08']);
    expect(await storage.listFiles()).toHaveLength(2);
  });

  it('starts a really new plan: the old plan on this device stays out of it', async () => {
    const storage = new TestStorage();
    const store = new MapStore();
    const old = sync(storage, { replica: new LocalReplica('r', planModel, undefined, store) });
    await old.open();
    addBlock(old, '2027-03-01', 'old private note');
    await old.flush();
    await storage.remove((await storage.listFiles())[0]!.fileId);

    const s = sync(storage, { replica: new LocalReplica('r', planModel, undefined, store) });
    await s.open();
    expect(s.getSnapshot().loadError).toBeInstanceOf(DocumentRemovedError);
    await s.open('new');
    await vi.advanceTimersByTimeAsync(0);
    expect(live(s.getSnapshot().doc!.blocks)).toEqual([]);
    expect(JSON.stringify(await storedDoc(storage))).not.toContain('old private note');
    expect(store.items.size).toBe(1); // a fresh copy of the new plan only
    expect(store.items.values().next().value).not.toContain('old private note');
  });

  it('when its file goes away (merged into an older one), finds the plan again and adds its changes', async () => {
    const storage = new TestStorage();
    const b = sync(storage, { replica: new LocalReplica('b', planModel, undefined, new MapStore()) });
    await b.open();
    const bFile = (await storage.listFiles())[0]!.fileId;
    // Meanwhile another device's plan is the one that counts, and B's file goes to the trash.
    await storage.create(otherDevicesPlan('2027-11-08'));
    await storage.remove(bFile);
    const gone = Object.assign(new Error('trashed'), { fileGone: true });
    storage.failSaves = [gone];
    addBlock(b, '2027-12-07');
    await vi.advanceTimersByTimeAsync(1500); // the save meets the trashed file; the plan is looked up again
    await vi.advanceTimersByTimeAsync(100); // and the merged plan is saved
    expect(b.getSnapshot().loadError).toBeNull();
    expect((await storedBlocks(storage)).sort()).toEqual(['2027-11-08', '2027-12-07']);
  });

  it('signs out after at most a few seconds when Drive does not answer', async () => {
    const storage = new (class extends TestStorage {
      hang = false;
      override save(calendarId: string, doc: PlanDoc, base: string) {
        return this.hang ? new Promise<SaveResult>(() => {}) : super.save(calendarId, doc, base);
      }
    })();
    const s = sync(storage, { closeWaitMs: 5000 });
    await s.open();
    storage.hang = true;
    addBlock(s, '2027-03-01');
    let done: boolean | undefined;
    void s.close().then((clean) => (done = clean));
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(false); // not saved: the device's copy keeps it
  });

  it('tries opening again by itself after a passing failure, as the message says', async () => {
    const storage = new (class extends TestStorage {
      failLists = 1;
      override async listFiles() {
        if (this.failLists-- > 0) throw Object.assign(new Error('503'), { retryable: true });
        return super.listFiles();
      }
    })();
    const s = sync(storage);
    await s.open();
    expect(s.getSnapshot().loadError).not.toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.getSnapshot().loadError).toBeNull();
    expect(s.getSnapshot().doc).not.toBeNull();
  });
});

describe('DocumentSync: old floating days', () => {
  it('says how many became annual leave, and saves that once', async () => {
    const storage = new TestStorage();
    const old = otherDevicesPlan('2027-11-08');
    const floating = { ...typeByKey(old, 'annual')!, id: 'old-floating', key: 'floating' as never, budget: 'floating' as never };
    const block = live(old.blocks)[0]!;
    const file = {
      ...old,
      leaveTypes: { ...old.leaveTypes, [floating.id]: floating },
      blocks: { [block.id]: { ...block, typeId: floating.id } },
    };
    await storage.create(migrate(JSON.parse(JSON.stringify(file))) as PlanDoc);
    // MemoryStorage keeps documents as given; the file as Drive would hand it out goes through migrate on load.
    const s = sync(
      new (class extends TestStorage {
        override async load(id: string) {
          const { version } = await storage.load(id);
          return { doc: migrate(JSON.parse(JSON.stringify(file))), version };
        }
        override listFiles = () => storage.listFiles();
        override save = (id: string, doc: PlanDoc, base: string) => storage.save(id, doc, base);
        override version = (id: string) => storage.version(id);
      })(),
    );
    await s.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.getSnapshot().notices).toContainEqual({ kind: 'floating', count: 1 });
    expect(storage.saves).toBe(1); // the converted plan is written back once
    expect(Object.values((await storedDoc(storage)).leaveTypes).some((t) => t.key === ('floating' as never))).toBe(false);
  });
});

describe('DocumentSync: after sign-out, deleted plans, replaced plans', () => {
  it('never looks for its plan again once closed (a later sign-in is someone else)', async () => {
    const storage = new (class extends TestStorage {
      lists = 0;
      override async listFiles() {
        this.lists++;
        return super.listFiles();
      }
    })();
    const s = sync(storage);
    await s.open();
    storage.failSaves = [Object.assign(new Error('gone'), { fileGone: true })];
    addBlock(s, '2027-03-01');
    const lists = storage.lists;
    await s.close(); // the last save meets a gone file after the sign-out
    await vi.advanceTimersByTimeAsync(60_000);
    expect(storage.lists).toBe(lists);
  });

  it('ignores a change that arrives after sign-out: the device copy stays cleared', async () => {
    const storage = new TestStorage();
    const store = new MapStore();
    const replica = new LocalReplica('r', planModel, undefined, store);
    const s = sync(storage, { replica });
    await s.open();
    await s.close();
    replica.clear(); // what signing out does
    addBlock(s, '2027-03-01'); // say, Google's picker answering late
    expect(store.items.size).toBe(0);
    expect(replica.read()).toBeNull();
  });

  it('asks before bringing a plan deleted for good back from a device copy', async () => {
    const storage = new TestStorage();
    const store = new MapStore();
    const first = sync(storage, { replica: new LocalReplica('r', planModel, undefined, store) });
    await first.open();
    addBlock(first, '2027-03-01', 'private');
    await first.flush();
    // Deleted for good in Drive: not listed, not in the trash.
    (storage as unknown as { files: Map<string, unknown> }).files.clear();

    const s = sync(storage, { replica: new LocalReplica('r', planModel, undefined, store) });
    await s.open();
    expect(s.getSnapshot().loadError).toBeInstanceOf(DocumentMissingError);
    expect(await storage.listFiles()).toEqual([]);
    await s.open('restore');
    await vi.advanceTimersByTimeAsync(0);
    expect(await storedBlocks(storage)).toEqual(['2027-03-01']);
  });

  it('keeps copies of a replaced plan out of the new one, on every device', async () => {
    const storage = new TestStorage();
    const laptop = new MapStore();
    const a = sync(storage, { replica: new LocalReplica('r', planModel, undefined, laptop) });
    await a.open();
    addBlock(a, '2027-03-01', 'old plan');
    await a.flush();
    await storage.remove((await storage.listFiles())[0]!.fileId);

    const phone = sync(storage, { replica: new LocalReplica('r', planModel, undefined, new MapStore()) });
    await phone.open();
    await phone.open('new');
    await vi.advanceTimersByTimeAsync(0);
    // The laptop opens the app again: its copy of the old plan must not come back.
    const again = sync(storage, { replica: new LocalReplica('r', planModel, undefined, laptop) });
    await again.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(await storedBlocks(storage)).toEqual([]);
    expect(laptop.items.values().next().value).not.toContain('old plan');
  });
});
