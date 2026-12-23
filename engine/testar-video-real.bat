@echo off
setlocal
title Helmet Tracker - teste do motor num video real
chcp 65001 >nul
set "PYTHONIOENCODING=utf-8"

rem Arraste um video em cima deste arquivo, ou de dois cliques nele e solte o video na janela
rem (o pedido fica no preview_overlay.py). O motor rastreia um quadrado no CENTRO do primeiro
rem frame (150 frames) e grava um video de conferencia em %TEMP%\Helmet Tracker - teste do motor.
rem O video original nao e alterado.

if not exist "%~dp0.venv\Scripts\python.exe" (
    echo Rode primeiro o testar-motor.bat ^(ele prepara o ambiente Python^).
    goto :fim
)
cd /d "%~dp0"
".venv\Scripts\python.exe" tools\preview_overlay.py "%~1" 150 affine

:fim
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
rem "exit" sem /b: com "&" no nome do video, o Windows corta o caminho e tentaria rodar o resto.
exit
