@echo off
setlocal
title Helmet Tracker - gerar o pacote
chcp 65001 >nul
cd /d "%~dp0.."

rem Gera dist\HelmetTracker-<versao>.zip e .zxp. Na primeira vez, cria um ambiente Python
rem so para isso em build\venv (precisa de internet so nessa vez).
rem Com o argumento "sem-pausa", nao espera tecla no fim.

if exist "build\venv\Scripts\python.exe" goto :pronto
py -3.13 -m venv build\venv
if errorlevel 1 goto :falha
build\venv\Scripts\python.exe -m pip install -r engine\requirements-build.txt
if errorlevel 1 goto :falha

:pronto
build\venv\Scripts\python.exe scripts\empacotar.py
if errorlevel 1 goto :falha
set "CODIGO=0"
goto :fim

:falha
echo.
echo O pacote NAO foi gerado.
set "CODIGO=1"

:fim
if /i "%~1"=="sem-pausa" exit /b %CODIGO%
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
exit /b %CODIGO%
