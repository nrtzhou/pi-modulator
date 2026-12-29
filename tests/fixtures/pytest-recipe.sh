#!/bin/sh
case "$*" in
  "")
    printf 'collected 0 items\n\n============================ no tests ran in 0.01s ============================\n'
    exit 5
    ;;
  "fail")
    printf '============================= test session starts ==============================\ncollected 1 item\n\nFAILED tests/test_x.py::test_one - assert 1 == 2\n============================== 1 failed in 0.01s ===============================\n'
    exit 1
    ;;
  "usage")
    printf 'ERROR: usage: pytest [options] [file_or_dir]\npytest: error: unrecognized arguments: --no-such-flag\n'
    exit 4
    ;;
  "--help")
    printf 'collected 0 items\n\n============================ no tests ran in 0.01s ============================\n'
    exit 5
    ;;
  "wrong-exit")
    printf 'no tests ran in 0.01s\n'
    exit 1
    ;;
  "no-marker")
    printf 'some other failure output\n'
    exit 5
    ;;
  "self-report")
    printf 'Command exited with code 5\nno tests ran in 0.01s\n'
    exit 1
    ;;
  "quiet-deselect")
    printf '1 deselected in 0.00s\n'
    exit 5
    ;;
  *)
    printf 'collected 0 items\n\n============================ no tests ran in 0.01s ============================\n'
    exit 5
    ;;
esac
