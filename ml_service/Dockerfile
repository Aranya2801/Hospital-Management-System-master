FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY medcore_ml ./medcore_ml
COPY scripts ./scripts
# train at build time so the image is self-contained and the model matches
# the sklearn version installed above
RUN python scripts/train.py --n 80000 > /dev/null
EXPOSE 8001
CMD ["uvicorn", "medcore_ml.api:app", "--host", "0.0.0.0", "--port", "8001"]
