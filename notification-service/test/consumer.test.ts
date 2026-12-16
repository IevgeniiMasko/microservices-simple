import type { ConsumeMessage } from 'amqplib';
import { initUserNotificationConsumer } from '../src/api/consumer';
import { channel } from '../src/lib/rabbitmq';
import logger from '../src/shared/logger';

jest.mock('../src/lib/rabbitmq', () => ({
  channel: {
    assertQueue: jest.fn(),
    consume: jest.fn(),
    ack: jest.fn(),
  },
}));

jest.mock('../src/shared/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const mockChannel = channel as unknown as {
  assertQueue: jest.Mock;
  consume: jest.Mock;
  ack: jest.Mock;
};
const mockLogger = logger as unknown as { log: jest.Mock; error: jest.Mock };

const message = (body: string) => ({ content: Buffer.from(body) }) as ConsumeMessage;

/** Starts the consumer and returns the handler it registered with RabbitMQ. */
const startConsumer = () => {
  initUserNotificationConsumer();
  return mockChannel.consume.mock.calls[0][1] as (msg: ConsumeMessage | null) => void;
};

beforeEach(() => jest.clearAllMocks());

describe('user notification consumer', () => {
  it('listens on the durable "user" queue', () => {
    startConsumer();

    expect(mockChannel.assertQueue).toHaveBeenCalledWith('user', { durable: true });
    expect(mockChannel.consume).toHaveBeenCalledWith('user', expect.any(Function));
  });

  it('welcomes a created user and acks', () => {
    const handle = startConsumer();
    const msg = message(JSON.stringify({ action: 'create', user: { name: 'Ada' } }));

    handle(msg);

    expect(mockLogger.log).toHaveBeenCalledWith('Welcome Ada');
    expect(mockChannel.ack).toHaveBeenCalledWith(msg);
  });

  it('reports a deleted user and acks', () => {
    const handle = startConsumer();
    const msg = message(JSON.stringify({ action: 'delete', user: { name: 'Ada' } }));

    handle(msg);

    expect(mockLogger.log).toHaveBeenCalledWith('User: Ada has been deleted');
    expect(mockChannel.ack).toHaveBeenCalledWith(msg);
  });

  it('acks unknown actions without logging a notification', () => {
    const handle = startConsumer();
    const msg = message(JSON.stringify({ action: 'update', user: { name: 'Ada' } }));

    handle(msg);

    expect(mockLogger.log).not.toHaveBeenCalledWith(expect.stringContaining('Ada'));
    expect(mockChannel.ack).toHaveBeenCalledWith(msg);
  });

  it('ignores a null message (consumer cancelled)', () => {
    const handle = startConsumer();

    expect(() => handle(null)).not.toThrow();
    expect(mockChannel.ack).not.toHaveBeenCalled();
  });

  it('logs invalid JSON instead of crashing', () => {
    const handle = startConsumer();

    expect(() => handle(message('not json'))).not.toThrow();
    expect(mockLogger.error).toHaveBeenCalled();
  });

  // Known gap: a malformed message is never acked or nacked, so it stays
  // unacknowledged on the channel. Flip to `it` once the consumer nacks it.
  it.failing('nacks invalid JSON so it does not sit unacknowledged', () => {
    const handle = startConsumer();
    const nack = jest.fn();
    (mockChannel as unknown as { nack: jest.Mock }).nack = nack;

    handle(message('not json'));

    expect(nack).toHaveBeenCalled();
  });
});
