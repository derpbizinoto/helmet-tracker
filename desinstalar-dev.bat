@echo off
setlocal EnableDelayedExpansion
title Desinstalar desenvolvimento - Helmet Tracker

rem Remove so a ligacao criada pelo instalar-dev.bat. Nao apaga o repositorio, os logs
rem nem os backups (%APPDATA%\Helmet Tracker), e nao mexe no PlayerDebugMode
rem (as outras extensoes Helmet tambem usam).

set "EXTDIR=%APPDATA%\Adobe\CEP\extensions"
set "DEST=%EXTDIR%\helmet-tracker"

if not exist "%DEST%" (
    echo Nada instalado.
    goto :fim
)
dir /A:L /B "%EXTDIR%" 2>nul | "%SystemRoot%\System32\findstr.exe" /I /X "helmet-tracker" >nul
if errorlevel 1 (
    echo %DEST% nao e uma ligacao de desenvolvimento; nao vou apagar.
    goto :fim
)
rmdir "%DEST%"
if errorlevel 1 (
    echo FALHA ao remover %DEST%
) else (
    echo Removido: %DEST%
)

:fim
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
