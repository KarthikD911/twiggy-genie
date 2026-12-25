FROM node:20.14.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
# Sanitized public summary only. Raw eval traces stay out of the image.
COPY evals/showcase-summary.json ./evals/showcase-summary.json
COPY tsconfig.base.json ./
RUN npm ci
RUN npm run build

FROM node:20.14.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV SERVE_WEB=true
ENV HOST=0.0.0.0
COPY --from=build /app /app
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start"]
