FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production SPENDEE_CONFIG_DIR=/data
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json /app/THIRD_PARTY_NOTICES.md ./
COPY LICENSE ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3333
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["serve"]
