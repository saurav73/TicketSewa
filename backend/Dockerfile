# Backend Dockerfile (used by docker-compose.yml).
# Multi-stage build: Maven packages the Spring Boot jar, then a slim JRE
# image runs it on port 8080. The root Dockerfile is the same build retargeted
# at Hugging Face Spaces (port 7860 via PORT); this one is the Compose API.
FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /app
COPY pom.xml ./
RUN mvn -q dependency:go-offline
COPY src src
RUN mvn -q -DskipTests package

FROM eclipse-temurin:17-jre
WORKDIR /app
COPY --from=build /app/target/ticketsewa-1.0.0.jar app.jar
EXPOSE 8080
# JAVA_OPTS lets small cloud instances cap the heap (e.g. -Xmx384m on 512MB boxes)
ENTRYPOINT ["sh", "-c", "java ${JAVA_OPTS:-} -jar app.jar"]
