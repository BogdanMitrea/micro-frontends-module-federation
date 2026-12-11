# AWS Lambda container image. The base image ships the Lambda Runtime Interface Emulator,
# so `docker run -p 9000:8080` gives you a local Lambda endpoint.
FROM public.ecr.aws/lambda/nodejs:20

COPY package.json ${LAMBDA_TASK_ROOT}/
RUN npm install --omit=dev --no-audit --no-fund

COPY index.mjs ${LAMBDA_TASK_ROOT}/

CMD ["index.handler"]
