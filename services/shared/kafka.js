// Kafka helpers: topic setup and a common event envelope.
import { randomUUID } from 'node:crypto';
import { Kafka, Partitioners, logLevel } from 'kafkajs';
import { INSTANCE } from './lib.js';

export const TOPICS = {
  CAT_EVENTS: 'cat-events',            // cat.listed, cat.viewed, cat.adopted, cat.removed
  ADOPTION_EVENTS: 'adoption-events',  // adoption.requested, adoption.approved, adoption.rejected, adoption.cancelled
};

export function createKafka(service) {
  return new Kafka({
    clientId: `${service}@${INSTANCE}`,
    brokers: (process.env.KAFKA_BROKERS ?? 'kafka:9092').split(','),
    logLevel: logLevel.WARN,
    retry: { initialRetryTime: 500, retries: 20 },
  });
}

export function createProducer(kafka) {
  return kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner, allowAutoTopicCreation: false });
}

/** Creates the topics with 3 partitions each (idempotent). */
export async function ensureTopics(kafka) {
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const missing = Object.values(TOPICS).filter((topic) => !existing.has(topic));
    if (!missing.length) return;
    await admin.createTopics({
      waitForLeaders: true,
      topics: missing.map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 })),
    });
  } catch (err) {
    if (!/already exists/i.test(err.message)) throw err;
  } finally {
    await admin.disconnect();
  }
}

/** Every event carries a unique id so consumers can deduplicate at-least-once deliveries. */
export function envelope(type, source, data) {
  return { id: randomUUID(), type, source, occurredAt: new Date().toISOString(), data };
}

/**
 * The key decides the partition: all events of the same cat land on the same
 * partition, so consumers see them in order (listed -> viewed -> adopted).
 */
export async function publishEvent(producer, topic, key, event) {
  await producer.send({
    topic,
    messages: [{ key: String(key), value: JSON.stringify(event), headers: { 'event-type': event.type } }],
  });
}
