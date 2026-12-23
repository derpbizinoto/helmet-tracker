@echo off
setlocal EnableDelayedExpansion
title Instalador de desenvolvimento - Helmet Tracker

rem Liga a pasta "extension" deste repositorio ao Premiere SEM copiar nada (juncao):
rem   %APPDATA%\Adobe\CEP\extensions\helmet-tracker  ->  <repositorio>\extension
rem Assim, toda alteracao no codigo vale na proxima vez que o painel for aberto.
rem O instalador para o usuario final (que copia os arquivos) vem na Fase 5.

echo ============================================
echo   Helmet Tracker - instalacao de desenvolvimento
echo ============================================
echo.

tasklist /FI "IMAGENAME eq Adobe Premiere Pro.exe" 2>nul | "%SystemRoot%\System32\find.exe" /I "Adobe Premiere Pro.exe" >nul
if not errorlevel 1 (
    echo O Premiere esta aberto. Feche o Premiere e rode o instalador de novo.
    goto :fim_erro
)

set "SRC=%~dp0extension"
set "EXTDIR=%APPDATA%\Adobe\CEP\extensions"
set "DEST=%EXTDIR%\helmet-tracker"

if not exist "%SRC%\CSXS\manifest.xml" (
    echo Nao achei a pasta extension ao lado deste instalador.
    goto :fim_erro
)

echo Origem:  %SRC%
echo Destino: %DEST%
echo.

echo [1/3] Preparando a pasta de extensoes...
if not exist "%EXTDIR%" (
    mkdir "!EXTDIR!"
    if errorlevel 1 (
        echo       FALHA ao criar !EXTDIR!
        goto :fim_erro
    )
)
echo       ok

echo [2/3] Criando a ligacao com o repositorio...
if exist "%DEST%" (
    dir /A:L /B "%EXTDIR%" 2>nul | "%SystemRoot%\System32\findstr.exe" /I /X "helmet-tracker" >nul
    if errorlevel 1 (
        echo       Ja existe uma pasta de verdade em:
        echo         !DEST!
        echo       Ela nao e uma ligacao de desenvolvimento, entao nao vou apagar.
        echo       Apague essa pasta a mao e rode de novo.
        goto :fim_erro
    )
    rmdir "!DEST!"
    echo       ligacao antiga removida
)
mklink /J "%DEST%" "%SRC%" >nul
if errorlevel 1 (
    echo       FALHA ao criar a ligacao.
    goto :fim_erro
)
echo       ok

echo [3/3] Liberando extensoes nao assinadas (PlayerDebugMode, CSXS 9 a 16)...
set "FALHAS="
for %%v in (9 10 11 12 13 14 15 16) do (
    reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
    if errorlevel 1 set "FALHAS=!FALHAS! %%v"
)
if defined FALHAS (
    echo       FALHA ao gravar no registro para CSXS:!FALHAS!
    goto :fim_erro
)
echo       ok

echo.
echo ============================================
echo   Pronto.
echo ============================================
echo.
echo Abra o Premiere e va em: Janela ^> Extensoes ^> Helmet Tracker
echo (Window ^> Extensions ^> Helmet Tracker no Premiere em ingles)
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
exit /b 0

:fim_erro
echo.
echo A instalacao NAO foi concluida.
echo Pressione qualquer tecla para fechar.
pause >nul
exit /b 1
