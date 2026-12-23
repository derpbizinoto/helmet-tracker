@echo off
setlocal EnableDelayedExpansion
title Instalador - Helmet Tracker

rem Observacao para quem for mexer: dentro de blocos ( ... ), use !VAR! e nao %VAR%.
rem Um ")" no caminho fecha o bloco antes da hora.

echo ============================================
echo   Instalador - Helmet Tracker
echo ============================================
echo.

"%SystemRoot%\System32\tasklist.exe" /FI "IMAGENAME eq Adobe Premiere Pro.exe" 2>nul | "%SystemRoot%\System32\find.exe" /I "Adobe Premiere Pro.exe" >nul
if not errorlevel 1 (
    echo O Premiere esta aberto. Feche o Premiere e rode o instalador de novo.
    goto :fim_erro
)

set "SRC=%~dp0helmet-tracker"
set "EXTDIR=%APPDATA%\Adobe\CEP\extensions"
set "DEST=%EXTDIR%\helmet-tracker"
set "NOVA=%EXTDIR%\..\helmet-tracker-instalando"

if not exist "%SRC%\CSXS\manifest.xml" goto :sem_origem
if not exist "%SRC%\bin\helmet-tracker-engine\helmet-tracker-engine.exe" goto :sem_origem

set "VERSAO="
for /f tokens^=2^ delims^=^" %%a in ('%SystemRoot%\System32\findstr.exe /C:"ExtensionBundleVersion" "%SRC%\CSXS\manifest.xml"') do (
    if not defined VERSAO set "VERSAO=%%a"
)
if defined VERSAO echo Versao:  !VERSAO!
echo Destino: %DEST%
echo.

rem Copia tudo para uma pasta ao lado e so depois troca: se a copia falhar, a versao
rem instalada antes continua funcionando.
echo [1/4] Copiando os arquivos ^(pode levar um minuto^)...
if exist "%NOVA%" rmdir /s /q "%NOVA%"
if not exist "%EXTDIR%" mkdir "%EXTDIR%"
"%SystemRoot%\System32\xcopy.exe" "%SRC%" "%NOVA%\" /E /I /H /Y /Q >nul
if errorlevel 1 (
    echo       FALHA ao copiar os arquivos. Ha espaco livre no disco?
    if exist "!NOVA!" rmdir /s /q "!NOVA!"
    goto :fim_erro
)
echo       ok

echo [2/4] Testando o motor de tracking...
"%NOVA%\bin\helmet-tracker-engine\helmet-tracker-engine.exe" --version >nul 2>&1
if errorlevel 1 (
    echo       FALHA: o motor nao abriu. O antivirus pode ter bloqueado:
    echo         helmet-tracker-engine.exe
    rmdir /s /q "!NOVA!"
    goto :fim_erro
)
echo       ok

echo [3/4] Trocando a versao instalada...
if exist "%DEST%" (
    rem Ligacao de desenvolvimento ^(juncao^): tira so a ligacao, NUNCA o que esta do outro lado.
    dir /A:L /B "!EXTDIR!" 2>nul | "%SystemRoot%\System32\findstr.exe" /I /X "helmet-tracker" >nul
    if errorlevel 1 (
        rmdir /s /q "!DEST!"
    ) else (
        rmdir "!DEST!"
        echo       ligacao de desenvolvimento removida ^(o repositorio nao foi tocado^)
    )
)
if exist "%DEST%" (
    echo       FALHA: a versao antiga esta em uso. Reinicie o computador e tente de novo.
    rmdir /s /q "!NOVA!"
    goto :fim_erro
)
move "%NOVA%" "%DEST%" >nul
if errorlevel 1 (
    echo       FALHA ao mover os arquivos. Rode o instalador de novo.
    goto :fim_erro
)
echo       ok

echo [4/4] Liberando a extensao no Premiere ^(PlayerDebugMode, CSXS 9 a 16^)...
set "FALHAS="
for %%v in (9 10 11 12 13 14 15 16) do (
    "%SystemRoot%\System32\reg.exe" add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
    if errorlevel 1 set "FALHAS=!FALHAS! %%v"
)
if defined FALHAS (
    echo       AVISO: nao consegui gravar no registro para CSXS:!FALHAS!
    echo       Se o painel nao abrir, me avise.
) else (
    echo       ok
)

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

:sem_origem
echo Nao achei a pasta helmet-tracker completa ao lado deste instalador.
echo Se voce abriu o .zip e clicou direto aqui, extraia tudo primeiro:
echo botao direito no .zip ^> Extrair tudo.

:fim_erro
echo.
echo A instalacao NAO foi concluida.
echo Pressione qualquer tecla para fechar.
pause >nul
exit /b 1
