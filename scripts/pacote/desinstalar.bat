@echo off
setlocal EnableDelayedExpansion
title Desinstalar - Helmet Tracker

rem Remove so a extensao. Os backups do Restaurar, o log e o preset ficam, e o
rem PlayerDebugMode tambem: as outras extensoes Helmet usam.

set "EXTDIR=%APPDATA%\Adobe\CEP\extensions"
set "DEST=%EXTDIR%\helmet-tracker"
set "CODIGO=0"

"%SystemRoot%\System32\tasklist.exe" /FI "IMAGENAME eq Adobe Premiere Pro.exe" 2>nul | "%SystemRoot%\System32\find.exe" /I "Adobe Premiere Pro.exe" >nul
if not errorlevel 1 (
    echo O Premiere esta aberto. Feche o Premiere e rode de novo.
    set "CODIGO=1"
    goto :fim
)
if not exist "%DEST%" (
    echo O Helmet Tracker nao esta instalado.
    goto :fim
)
dir /A:L /B "%EXTDIR%" 2>nul | "%SystemRoot%\System32\findstr.exe" /I /X "helmet-tracker" >nul
if errorlevel 1 (
    rmdir /s /q "%DEST%"
) else (
    rmdir "%DEST%"
)
if exist "%DEST%" (
    echo FALHA ao remover:
    echo   !DEST!
    set "CODIGO=1"
    goto :fim
)
echo Helmet Tracker removido.
echo.
echo Ficaram no computador, caso voce reinstale:
echo   %APPDATA%\Helmet Tracker       ^(backups do Restaurar, log e preset^)
echo   %LOCALAPPDATA%\Helmet Tracker  ^(trechos exportados^)
echo Se nao quiser guardar, apague essas pastas a mao.

:fim
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
exit /b %CODIGO%
