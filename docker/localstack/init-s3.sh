#!/bin/bash
echo "Creating LocalStack S3 Bucket: scraper-bucket..."
awslocal s3 mb s3://scraper-bucket
echo "S3 Bucket created successfully!"
