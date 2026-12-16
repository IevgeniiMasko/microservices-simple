import 'reflect-metadata';
import request from 'supertest';
import mongoose from 'mongoose';
import server from '../src/server';
import * as queue from '../src/shared/queue';
import * as db from './db';

jest.mock('../src/shared/queue', () => ({
  publish: jest.fn().mockResolvedValue(undefined),
}));

// keep test output readable: drop request logging and app logs
jest.mock('morgan', () => () => (_req: unknown, _res: unknown, next: () => void) => next());
jest.mock('../src/shared/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const publish = queue.publish as jest.MockedFunction<typeof queue.publish>;

const createUser = (body: { name?: string; email?: string }) =>
  request(server).post('/v1/users').send(body);

const lastPublished = () => {
  const [queueName, message] = publish.mock.calls[publish.mock.calls.length - 1];
  return { queueName, payload: JSON.parse(message) };
};

beforeAll(db.connect);
afterEach(async () => {
  await db.clear();
  publish.mockClear();
});
afterAll(db.disconnect);

describe('GET /health', () => {
  it('returns OK', async () => {
    const res = await request(server).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'OK' });
  });
});

describe('POST /v1/users', () => {
  it('creates a user and publishes a create event', async () => {
    const res = await createUser({ name: 'Ada', email: 'ada@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'Ada', email: 'ada@example.com' });
    expect(res.body.user._id).toEqual(expect.any(String));

    expect(publish).toHaveBeenCalledTimes(1);
    const { queueName, payload } = lastPublished();
    expect(queueName).toBe('user');
    expect(payload.action).toBe('create');
    expect(payload.user).toMatchObject({ _id: res.body.user._id, email: 'ada@example.com' });
  });

  it('accepts several users in a row', async () => {
    // guards against the stateful /g flag on the model's email regex
    for (const n of [1, 2, 3, 4]) {
      const res = await createUser({ name: `U${n}`, email: `u${n}@example.com` });
      expect(res.status).toBe(201);
    }
  });

  it('rejects a duplicate email with 409', async () => {
    await createUser({ name: 'Ada', email: 'ada@example.com' });
    publish.mockClear();

    const res = await createUser({ name: 'Other', email: 'ada@example.com' });

    expect(res.status).toBe(409);
    expect(res.body.errors[0].message).toBe('User already exists');
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    ['missing name', { email: 'a@example.com' }],
    ['empty name', { name: '', email: 'a@example.com' }],
    ['missing email', { name: 'Ada' }],
    ['invalid email', { name: 'Ada', email: 'not-an-email' }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await createUser(body);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid input data');
    expect(publish).not.toHaveBeenCalled();
  });

  it('returns 500 when publishing to RabbitMQ fails', async () => {
    publish.mockRejectedValueOnce(new Error('channel closed'));

    const res = await createUser({ name: 'Ada', email: 'ada@example.com' });

    expect(res.status).toBe(500);
    expect(res.body.errors[0].message).toBe('Something went wrong');
  });
});

describe('GET /v1/users', () => {
  beforeEach(async () => {
    for (let i = 1; i <= 5; i++) {
      await createUser({ name: `User ${i}`, email: `user${i}@example.com` });
    }
  });

  it('returns the first page', async () => {
    const res = await request(server).get('/v1/users').query({ page: 1, limit: 2 });

    expect(res.status).toBe(200);
    expect(res.body.users.map((u: { name: string }) => u.name)).toEqual(['User 1', 'User 2']);
  });

  it('returns later pages', async () => {
    const page2 = await request(server).get('/v1/users').query({ page: 2, limit: 2 });
    const page3 = await request(server).get('/v1/users').query({ page: 3, limit: 2 });

    expect(page2.body.users.map((u: { name: string }) => u.name)).toEqual(['User 3', 'User 4']);
    expect(page3.body.users.map((u: { name: string }) => u.name)).toEqual(['User 5']);
  });

  it('returns an empty list past the last page', async () => {
    const res = await request(server).get('/v1/users').query({ page: 10, limit: 2 });

    expect(res.status).toBe(200);
    expect(res.body.users).toEqual([]);
  });

  it.each([
    ['missing paging params', {}],
    ['page 0', { page: 0, limit: 2 }],
    ['limit 0', { page: 1, limit: 0 }],
    ['non-numeric page', { page: 'abc', limit: 2 }],
    ['fractional limit', { page: 1, limit: 1.5 }],
  ])('rejects %s with 400', async (_label, query) => {
    const res = await request(server).get('/v1/users').query(query);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid input data');
  });
});

describe('GET /v1/users/:id', () => {
  it('returns the user', async () => {
    const created = await createUser({ name: 'Ada', email: 'ada@example.com' });

    const res = await request(server).get(`/v1/users/${created.body.user._id}`);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ _id: created.body.user._id, name: 'Ada' });
  });

  // Known gaps: these document the desired behaviour and currently fail.
  // `it.failing` passes while the bug exists and turns red once it is fixed,
  // at which point it should become a plain `it`.
  it.failing('returns 404 for an unknown id (currently 200 with user: null)', async () => {
    const res = await request(server).get(`/v1/users/${new mongoose.Types.ObjectId()}`);
    expect(res.status).toBe(404);
  });

  it.failing('returns 400 for a malformed id (currently 500)', async () => {
    const res = await request(server).get('/v1/users/not-an-id');
    expect(res.status).toBe(400);
  });
});

describe('PUT /v1/users/:id', () => {
  it('updates the user', async () => {
    const created = await createUser({ name: 'Ada', email: 'ada@example.com' });
    const id = created.body.user._id;

    const res = await request(server)
      .put(`/v1/users/${id}`)
      .send({ name: 'Ada Lovelace', email: 'lovelace@example.com' });

    expect(res.status).toBe(200);
    const fetched = await request(server).get(`/v1/users/${id}`);
    expect(fetched.body.user).toMatchObject({ name: 'Ada Lovelace', email: 'lovelace@example.com' });
  });

  it('allows a partial update', async () => {
    const created = await createUser({ name: 'Ada', email: 'ada@example.com' });
    const id = created.body.user._id;

    const res = await request(server).put(`/v1/users/${id}`).send({ name: 'Countess' });

    expect(res.status).toBe(200);
    const fetched = await request(server).get(`/v1/users/${id}`);
    expect(fetched.body.user).toMatchObject({ name: 'Countess', email: 'ada@example.com' });
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(server)
      .put(`/v1/users/${new mongoose.Types.ObjectId()}`)
      .send({ name: 'Nobody' });

    expect(res.status).toBe(404);
    expect(res.body.errors[0].message).toBe('Incorrect user id');
  });

  it('rejects an invalid email with 400', async () => {
    const created = await createUser({ name: 'Ada', email: 'ada@example.com' });

    const res = await request(server)
      .put(`/v1/users/${created.body.user._id}`)
      .send({ email: 'nope' });

    expect(res.status).toBe(400);
  });

  it.failing('returns 409 when the new email is taken (currently 500)', async () => {
    await createUser({ name: 'Ada', email: 'ada@example.com' });
    const other = await createUser({ name: 'Bob', email: 'bob@example.com' });

    const res = await request(server)
      .put(`/v1/users/${other.body.user._id}`)
      .send({ email: 'ada@example.com' });

    expect(res.status).toBe(409);
  });
});

describe('DELETE /v1/users/:id', () => {
  it('deletes the user and publishes a delete event', async () => {
    const created = await createUser({ name: 'Ada', email: 'ada@example.com' });
    const id = created.body.user._id;
    publish.mockClear();

    const res = await request(server).delete(`/v1/users/${id}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Deleted successfully' });

    expect(publish).toHaveBeenCalledTimes(1);
    const { queueName, payload } = lastPublished();
    expect(queueName).toBe('user');
    expect(payload).toMatchObject({ action: 'delete', user: { _id: id } });

    const list = await request(server).get('/v1/users').query({ page: 1, limit: 10 });
    expect(list.body.users).toEqual([]);
  });

  it('returns 404 for an unknown id and publishes nothing', async () => {
    const res = await request(server).delete(`/v1/users/${new mongoose.Types.ObjectId()}`);

    expect(res.status).toBe(404);
    expect(publish).not.toHaveBeenCalled();
  });
});
