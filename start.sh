#!/bin/bash

# Smart Display 2 Startup Script
# This script sets up and starts the smart display application

echo "🚀 Starting Smart Display 2..."
cd "$(dirname "$0")" || exit 1

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed. Please install Node.js first."
    echo "   Run: sudo apt install -y nodejs npm"
    exit 1
fi

# Check if npm is installed
if ! command -v npm &> /dev/null; then
    echo "❌ npm is not installed. Please install npm first."
    exit 1
fi

# Install dependencies if node_modules doesn't exist
if [ ! -d "node_modules" ]; then
    echo "📦 Installing dependencies..."
    npm ci --omit=dev
fi

# Check if .env file exists
if [ ! -f ".env" ]; then
    echo "⚠️  .env file not found. Creating from template..."
    if [ -f "env.example" ]; then
        cp env.example .env
        echo "📝 Please edit .env file with your API keys and settings"
    else
        echo "❌ env.example not found. Please create .env file manually."
        exit 1
    fi
fi

# Google Calendar and Health need a saved sign-in
if [ ! -f "token.json" ]; then
    echo "⚠️  token.json not found, so Google Calendar is off."
    echo "   Run 'node setup-oauth.js' on a computer with a browser and copy token.json here"
fi

echo "✅ Starting Smart Display server..."
echo "🌐 Access the display at: http://localhost:3000"
echo "🔄 Press Ctrl+C to stop the server"

# exec node directly, so neither npm nor this shell stays in memory
exec node --max-old-space-size=96 server.js
