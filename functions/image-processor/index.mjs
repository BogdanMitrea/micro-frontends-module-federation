// image-processor: a stateless function (FaaS) that turns an uploaded cat photo into
// a web-friendly photo + a square thumbnail.
//
// Packaged as an AWS Lambda container image. Locally it runs behind the Lambda Runtime
// Interface Emulator (built into the base image), invoked with:
//   POST http://image-processor:8080/2015-03-31/functions/function/invocations
// The same image deploys unchanged to AWS Lambda.
import sharp from 'sharp';

const MAX_INPUT_BYTES = 8 * 1024 * 1024;

export const handler = async (event) => {
  // Accept direct invocations ({ image }) and API Gateway / function URL style ({ body: "{...}" }).
  const payload = typeof event?.body === 'string' ? JSON.parse(event.body) : event;
  if (!payload?.image) throw new Error('`image` (base64) is required');

  const input = Buffer.from(payload.image, 'base64');
  if (input.length > MAX_INPUT_BYTES) throw new Error('Image is larger than 8 MB');

  const started = Date.now();
  const meta = await sharp(input).metadata();
  if (!meta.width || !meta.height) throw new Error('Unsupported or corrupt image');

  const [photo, thumbnail] = await Promise.all([
    sharp(input)
      .rotate() // honour EXIF orientation from phone cameras
      .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer(),
    sharp(input)
      .rotate()
      .resize(320, 320, { fit: 'cover', position: sharp.strategy.attention }) // crop around the interesting part (the cat!)
      .webp({ quality: 70 })
      .toBuffer(),
  ]);

  console.log(JSON.stringify({
    msg: 'processed image',
    input: { format: meta.format, width: meta.width, height: meta.height, bytes: input.length },
    output: { photoBytes: photo.length, thumbnailBytes: thumbnail.length },
    ms: Date.now() - started,
  }));

  return {
    contentType: 'image/webp',
    original: { format: meta.format, width: meta.width, height: meta.height, bytes: input.length },
    photo: photo.toString('base64'),
    thumbnail: thumbnail.toString('base64'),
  };
};
