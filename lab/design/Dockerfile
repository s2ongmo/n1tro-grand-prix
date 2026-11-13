FROM python:3.13-slim-bookworm

COPY app.py /app/app.py
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

EXPOSE 8000
CMD ["python", "-B", "/app/app.py"]
