# Built on the server by deploy/run-e2e.sh. The tag must match @playwright/test in package.json.
FROM mcr.microsoft.com/playwright:v1.65.1-noble
WORKDIR /e2e
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
USER pwuser
ENV E2E_SESSION=/session/session.json E2E_RESULTS=/results
CMD ["npx", "playwright", "test"]
