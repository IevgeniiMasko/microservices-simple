# Microservices Application with User and Notification Services

This project demonstrates a microservices architecture using Node.js, TypeScript, Docker, and RabbitMQ. It consists of two microservices: **User Service** and **Notification Service**.

## Overview

The User Service handles user management with CRUD operations, while the Notification Service listens for events from RabbitMQ and sends notifications based on user actions.

## Setup & Installation

1. **Clone the repository**:

   ```bash
   git clone https://github.com/your-username/your-repo-name.git
   cd your-repo-name
   ```

2. **Setting Up Environment Variables**

   copy .env.example to .env for each service

3. **Build and start the services**:

   ```bash
   docker-compose up --build
   ```

## Running tests

Each service has its own type check and Jest suite:

```bash
cd user-service   # or notification-service
npm ci
npm run typecheck
npm test
```

The user-service tests hit the real Express app with a mocked RabbitMQ publisher. They need MongoDB: by default they start an in-memory one via `mongodb-memory-server` (downloads a `mongod` binary on first run). To use an existing instance instead, e.g. `docker run -d -p 27017:27017 mongo:7`:

```bash
MONGODB_TEST_URI=mongodb://localhost:27017 npm test
```

Tests marked `it.failing` describe known bugs; they pass while the bug exists and go red once it is fixed, at which point switch them to `it`.

GitHub Actions (`.github/workflows/ci.yml`) runs the type check and tests for both services on every push to `main` and every pull request.
