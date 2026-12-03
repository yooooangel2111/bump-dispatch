@echo off
rem Windows: double-click to start. Menu: website / presentation / backup / tests.
rem Uses system Node.js 24+, or downloads official portable Node.js into tools\runtime.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\run.ps1" %*
if errorlevel 1 pause
