@echo off
rem Double-clique sur ce fichier pour lancer le bot.
rem Pour l'arreter : ferme cette fenetre.
chcp 65001 >nul
cd /d "%~dp0"
title Bot de l'agence

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe. Installe-le depuis https://nodejs.org ^(version LTS^), puis relance ce fichier.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Premiere installation, patiente une minute...
  call npm install
)

:boucle
node index.js
echo.
echo Le bot s'est arrete. Il redemarre dans 15 secondes... ^(ferme cette fenetre pour l'arreter^)
timeout /t 15 >nul
goto boucle
