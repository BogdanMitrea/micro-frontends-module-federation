# One Dockerfile for every Node.js microservice: docker build --build-arg SERVICE=catalog-service ./services
FROM node:20.18.0-alpine

ARG SERVICE
WORKDIR /app

COPY ${SERVICE}/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY ${SERVICE}/src ./src
# Small cross-cutting helpers (JWT verification, HTTP plumbing, broker helpers) baked into every image.
COPY shared ./src/shared

USER node
EXPOSE 3000
CMD ["node", "src/index.js"]
