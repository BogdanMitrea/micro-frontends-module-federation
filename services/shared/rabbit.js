// RabbitMQ helpers: connection handling and the shared topology names.
import amqp from 'amqplib';

export const EXCHANGE = 'adoptions';          // topic exchange, routing keys: adoption.<event>
export const DEAD_LETTER_EXCHANGE = 'adoptions.dlx';

export async function connectRabbit(url = process.env.RABBITMQ_URL) {
  const conn = await amqp.connect(url);
  conn.on('error', (err) => console.error('[rabbitmq] connection error:', err.message));
  conn.on('close', () => {
    // Crash-only design: let Docker restart us with a fresh connection and topology.
    console.error('[rabbitmq] connection closed, exiting');
    process.exit(1);
  });
  return conn;
}
