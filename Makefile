
SHELL := /bin/sh

DEV := docker compose -f docker-compose.dev.yml

.PHONY: up down logs build restart shell install migrate migration-create seed prisma-generate lint format prod-up prod-down prod-logs prod-build prod-migrate clean help		

up:
	$(DEV) up -d

down:
	$(DEV) down

api-logs:
	$(DEV) logs -f api

db-logs:
	$(DEV) logs -f postgres	

build:
	$(DEV) build 

restart:
	$(DEV) restart api

shell:
	$(DEV) exec api sh

migrate:
	$(DEV) exec api pnpm prisma migrate dev

reset-db:
	$(DEV) exec api pnpm prisma migrate reset

seed:
	$(DEV) exec api pnpm prisma db seed

prisma-generate:
	$(DEV) exec api pnpm prisma generate

lint:
	$(DEV) exec api pnpm lint

format:
	$(DEV) exec api pnpm format

clean:
	$(DEV) down
	$(DEV) down -v
	docker image prune -f

help:
	@echo "Development:"
	@echo "  make up                - Start development containers"
	@echo "  make down              - Stop development containers"
	@echo "  make api-logs          - Follow API logs"
	@echo "  make db-logs           - Follow database logs"
	@echo "  make build             - Build development containers"
	@echo "  make restart           - Restart API container"
	@echo "  make shell             - Open API container shell"
	@echo "  make migrate           - Run database migrations"
	@echo "  make reset-db          - Reset database and migrations"
	@echo "  make seed              - Seed database"
	@echo "  make prisma-generate   - Generate Prisma client"
	@echo "  make lint              - Run ESLint"
	@echo "  make format            - Format code"
	@echo ""
	@echo "Cleanup:"
	@echo "  make clean             - Stop containers and remove volumes and unused images"
