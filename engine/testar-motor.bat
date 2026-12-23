@echo off
setlocal
title Helmet Tracker - testes do motor
chcp 65001 >nul
set "PYTHONIOENCODING=utf-8"
cd /d "%~dp0"

rem Roda os testes automaticos do motor (Fase 1) com videos sinteticos.
rem Na primeira vez, cria o ambiente Python em engine\.venv (precisa de internet so nessa vez).

if not exist ".venv\Scripts\python.exe" (
    echo Criando o ambiente Python do motor ^(so na primeira vez^)...
    py -3.13 -m venv .venv
    if errorlevel 1 (
        echo FALHA ao criar o ambiente. O Python 3.13 esta instalado?
        goto :fim
    )
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo FALHA ao instalar as dependencias.
        goto :fim
    )
)

echo.
echo Rodando os testes do motor (leva menos de 1 minuto)...
echo.
".venv\Scripts\python.exe" -m unittest discover -s tests -v
if errorlevel 1 (
    echo.
    echo ALGUM TESTE FALHOU. Copie esta janela e me mande.
) else (
    echo.
    echo TODOS OS TESTES PASSARAM.
)

:fim
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
